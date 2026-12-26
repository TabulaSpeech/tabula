// Why: the judge typed "Ranks due" and turned the wheel to scroll on. The wheel changed 12 to 9, with no message.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../build-events.mjs';
import { serve } from './tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

test('the wheel over "Ranks due" leaves the number', { timeout: 60000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'events-wheel-')), server = await serve(build(join(temp, 'build'))), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } }), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '/#/settings/timer'); const box = page.locator('#set-due'); await box.waitFor(); await box.fill('12');
  await box.hover(); for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 60);
  await page.waitForFunction(() => document.activeElement.id !== 'set-due'); await page.waitForTimeout(200);
  assert.deepEqual([await box.inputValue(), errors], ['12', []]);
  // The box takes what was typed, as when the judge leaves it.
  await page.reload(); await box.waitFor(); assert.equal(await box.inputValue(), '12');
});
