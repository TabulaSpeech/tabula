// Screenshots of the shared options menu demo (scripts/menu-demo.mjs), for design review. Run by hand; not a test.
//   node scripts/menu-shots.mjs [folder]     (default folder: docs/design/events-review)
// Saves core-menu-{390,1280}-{light,dark}.jpg with the menu open and the second item focused. Needs Playwright.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../events/tools/serve.mjs';
import { MENU_DEMO } from './menu-demo.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv[2] || join(ROOT, 'docs/design/events-review');
mkdirSync(out, { recursive: true });

const server = await serve(ROOT);
const browser = await chromium.launch();
try {
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: 420 }, colorScheme: theme, hasTouch: width < 820, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route(server.url + '/__menu-demo.html', (r) => r.fulfill({ contentType: 'text/html', body: MENU_DEMO }));
    await page.goto(server.url + '/__menu-demo.html');
    await page.waitForFunction(() => window.ready === true);
    await page.locator('#one').focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    const file = join(out, 'core-menu-' + width + '-' + theme + '.jpg');
    await page.screenshot({ path: file, type: 'jpeg', quality: 80 });
    console.log(file);
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
