// Copy check for both tours (Debate ?demo=, Speech Events ?demo=events). Walks every chapter and checks that each control
// the guide text names (the instruction and its Details) exists and is visible at that step, also inside the menu that
// holds it. This is the guard the behaviour tests lacked: they passed while the guides named controls the app no longer had.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build as buildApp } from './build-app.mjs';
import { build as buildEvents } from './build-events.mjs';
import { serve } from './events/tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

// Control names the guides may use, and the extra words a control may carry (an icon button's aria-label).
// A name is checked only when the guide writes it with this exact case, so "edit, move or link" (verbs) is not a
// control name, while "Open Flow options" is. Undo, Pause and Resume are left out on purpose: they show only after an
// action (a removal, or while a speech plays), so the guide may describe them before they are on screen.
// CHANGED: 'Tabula website' was 'See plans'; the app no longer tells a judge to buy.
const DEBATE_NAMES = ['+ Entry', 'Flow options', 'Flow tools', '⋯', '↪', 'Flow Check', 'Draft', 'Draft with AI', 'Run', 'Respond',
  'Extend', 'Extend or cross-apply', 'Begin', 'Ready', 'Details', 'Live Eval', 'Analysis', 'Tabula website', 'Check my rounds', 'Watch speech'];
const EVENTS_NAMES = ['⋯', 'Speaker details', 'Speaker view', 'Room options', 'Save as PDF', 'Copy', 'Copy all', 'Print', 'Use this',
  'Keep mine', 'Strength', 'Tags', 'Sentence starters', 'My day', 'My season', 'Congress', 'Back to judge view', 'Play speech',
  'Try the timer', 'Show me', 'Skip to practice'];

let browser, debate, events, outA, outE;
const scratch = existsSync('/Volumes/cre-scratch') ? '/Volumes/cre-scratch' : tmpdir();
before(async () => {
  outA = mkdtempSync(join(scratch, 'copy-check-app-')); outE = mkdtempSync(join(scratch, 'copy-check-events-'));
  debate = await serve(buildApp(outA)); events = await serve(buildEvents(outE)); browser = await chromium.launch();
});
after(async () => {
  await browser?.close(); await debate?.close(); await events?.close();
  for (const out of [outA, outE]) if (out) rmSync(out, { recursive: true, force: true });
});

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The names the text holds, as whole words (a symbol name such as ⋯ matches anywhere).
function namedIn(text, names) {
  return names.filter(n => new RegExp((/^\w/.test(n) ? '(?<![\\w+])' : '') + escape(n) + (/\w$/.test(n) ? '(?!\\w)' : '')).test(text));
}
// In the page: is a visible control with this name on screen? Looks at buttons, links, menu items, tabs, labels and
// summaries. A control's name is its aria-label, else its text. It matches when it is the name, or the name followed by
// more words: "Copy" matches "Copy ranks", and "Strength" does not match "Strengths" or "Mark as a strength".
// An inert screen (Speech Events Watch mode) still counts: it is shown, not hidden.
function findControl(name) {
  const visible = el => el.getClientRects().length && (!el.checkVisibility || el.checkVisibility());
  // A leading icon glyph ("☷ Flow options") is not part of the name; the control symbols the guides use are kept.
  const norm = t => (t || '').replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}+⋯↪]+ ?/u, '');
  const fits = label => label === name || label.startsWith(name + ' ');
  // A control may hold a title and a second line ("Speaker details" over "Nothing set"); its first child is its name.
  // An icon button that draws the ellipsis icon shows ⋯.
  const labels = el => [el.getAttribute('aria-label'), el.textContent, el.firstElementChild?.textContent,
    el.querySelector('use[href="#i-ellipsis"]') ? '⋯' : ''].map(norm);
  return [...document.querySelectorAll('button, a, summary, select, label, [role=menuitem], [role=tab]')]
    .some(el => visible(el) && labels(el).some(fits));
}
async function stillMissing(page, names) {
  const left = [];
  for (const n of names) if (!(await page.evaluate(findControl, n))) left.push(n);
  return left;
}
// A name not on screen may appear after the step's own cued action (the cue opens the AI edit panel or an entry's ⋯
// menu). Press the cue once and look again. Then open only the menus the text itself names (⋯, Room options).
async function missingAfterMenus(page, names) {
  let missing = await stillMissing(page, names);
  if (!missing.length) return missing;
  const cue = page.locator('.demo-target:not(#demo-next):not([data-demo]), .events-demo-target:not([data-demo])');
  if (await cue.count()) {
    await cue.first().evaluate(el => el.click());
    await page.waitForTimeout(1600); // a saved AI answer takes about a second to arrive
    missing = await stillMissing(page, missing);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => { for (const b of document.querySelectorAll('button[aria-haspopup="menu"]')) if (['', '⋯'].includes(b.textContent.trim())) b.dataset.copyCheckDots = ''; });
  for (const menu of names.filter(n => MENUS[n])) {
    if (!missing.length) break;
    // Several buttons can be that menu (each entry's ⋯, each comment's AI menu): open each in turn, at most 5.
    // Hold the buttons themselves: opening one menu can redraw the others, and a redrawn one is skipped.
    const triggers = (await page.locator(MENUS[menu]).filter({ visible: true }).elementHandles()).slice(0, 5);
    for (const trigger of triggers) {
      if (!missing.length) break;
      if (!(await trigger.evaluate(el => { if (!el.isConnected) return false; el.click(); return true; }))) continue;
      await page.waitForTimeout(200);
      missing = await stillMissing(page, missing);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    }
  }
  return missing;
}
// The menus a guide may name, and their triggers.
// An icon-only menu button (no text, or only the ⋯ glyph) is a ⋯ menu; the page marks those before the lookup.
const MENUS = { '⋯': '[data-item-action="menu"], [data-copy-check-dots]', 'Room options': '#room-more' };

async function open(url, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(url);
  return { context, page };
}

for (const format of ['policy', 'ld', 'pf']) for (const width of [1280, 390]) {
  // Why: a Debate chapter that names a control the app moved or renamed sends a judge looking for something that is not
  // there, at the moment the tour is meant to teach it.
  test(`Debate ${format} tour names only controls on screen at ${width}px`, async () => {
    const { context, page } = await open(debate.url + '/?demo=' + format, width);
    try {
      await page.locator('#demo-chapter').waitFor();
      const steps = await page.evaluate(() => demoUi.steps.map(s => s.id));
      const problems = [];
      for (const [i, id] of steps.entries()) {
        await page.locator('#demo-chapter').selectOption(String(i));
        await page.waitForFunction(() => !demoUi.busy);
        // Follow the tour in order, as a visitor does: play each speech, so later chapters have flow entries.
        if (await page.locator('#demo-watch').isVisible()) {
          await page.locator('#demo-watch').click();
          await page.waitForFunction(() => !demoUi.busy, null, { timeout: 60000 });
        }
        await page.waitForTimeout(250);
        const text = await page.evaluate(() => document.querySelector('#demo-body').textContent + '\n' + (document.querySelector('#demo-details')?.textContent || ''));
        const missing = await missingAfterMenus(page, namedIn(text, DEBATE_NAMES));
        if (missing.length) problems.push(`${id}: ${missing.join(', ')}`);
        const cue = await page.evaluate(() => { const t = document.querySelector('.demo-target'); return t ? Boolean(t.getClientRects().length) : null; });
        if (cue === false) problems.push(`${id}: the cue points at a hidden control`);
      }
      assert.deepEqual(problems, []);
    } finally { await context.close(); }
  });
}

for (const width of [1280, 390]) {
  // Why: the same guard for Speech Events, in both Watch and Try, because each mode shows its own instruction.
  test(`Speech Events tour names only controls on screen at ${width}px`, async () => {
    const { context, page } = await open(events.url + '/?demo=events', width);
    try {
      await page.locator('#demo-heading').waitFor();
      const count = await page.locator('[data-chapters] option:not([disabled])').count();
      const problems = [];
      // Watch first, then Try. Try starts on room setup; Skip to practice then opens the ready-made room for the rest.
      // Watch checks its own instruction; Details describe the practice, so they are checked in Try.
      const order = [...Array(count).keys()].map(i => ['watch', i]).concat([['try', 0], ['skip'], ...[...Array(count).keys()].slice(1).map(i => ['try', i])]);
      for (const [mode, i] of order) {
        if (mode === 'skip') {
          if (!(await page.locator('[data-guide]').evaluate(e => e.open))) await page.locator('[data-demo="more"]').click();
          await page.locator('[data-demo="skip"]').click(); await page.waitForTimeout(300); continue;
        }
        await page.locator('[data-chapters]').selectOption(String(i));
        await page.waitForTimeout(300);
        const tryLabel = await page.locator('[data-demo="try"]').innerText();
        if ((mode === 'try') !== (tryLabel === 'Watch')) { await page.locator('[data-demo="try"]').click(); await page.waitForTimeout(300); }
        const text = await page.evaluate(m => document.querySelector('[data-instruction]').textContent + '\n' + (m === 'try' ? document.querySelector('[data-guide] p')?.textContent || '' : ''), mode);
        const missing = await missingAfterMenus(page, namedIn(text, EVENTS_NAMES));
        if (missing.length) problems.push(`${mode} ${i + 1}: ${missing.join(', ')}`);
        const cue = await page.evaluate(() => { const t = document.querySelector('.events-demo-target'); return t ? Boolean(t.getClientRects().length) : null; });
        if (cue === false) problems.push(`${mode} ${i + 1}: the cue points at a hidden control`);
      }
      assert.deepEqual(problems, []);
    } finally { await context.close(); }
  });
}
