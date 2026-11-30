// Screenshots of the shared detail sheet demo (scripts/sheet-demo.mjs), for design review. Run by hand; not a test.
//   node scripts/sheet-shots.mjs [folder]     (default folder: docs/design/events-review)
// Saves core-sheet-{390,1280}-{light,dark}.jpg with the sheet open on the third of six items. Needs Playwright.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../events/tools/serve.mjs';
import { SHEET_DEMO } from './sheet-demo.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv[2] || join(ROOT, 'docs/design/events-review');
mkdirSync(out, { recursive: true });

const server = await serve(ROOT);
const browser = await chromium.launch();
try {
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: width < 820 ? 760 : 560 }, colorScheme: theme, hasTouch: width < 820, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route(server.url + '/__sheet-demo.html', (r) => r.fulfill({ contentType: 'text/html', body: SHEET_DEMO }));
    await page.goto(server.url + '/__sheet-demo.html');
    await page.waitForFunction(() => window.ready === true);
    await page.locator('#row-2').click();
    const file = join(out, 'core-sheet-' + width + '-' + theme + '.jpg');
    await page.screenshot({ path: file, type: 'jpeg', quality: 80 });
    console.log(file);
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
