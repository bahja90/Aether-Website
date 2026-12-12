// Renders tools/og/og-image.html to dist/assets/og-image.png at 1200×630.
// Needs Playwright with Chromium: `node tools/og/render.mjs`
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

// CommonJS require so a globally installed Playwright (NODE_PATH) works too.
const {chromium} = createRequire(import.meta.url)('playwright');

const src = new URL('./og-image.html', import.meta.url);
const out = fileURLToPath(new URL('../../dist/assets/og-image.png', import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({viewport: {width: 1200, height: 630}, deviceScaleFactor: 1, reducedMotion: 'reduce'});
await page.goto(src.href);
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
await page.screenshot({path: out, type: 'png'});
await browser.close();
console.log(`wrote ${out}`);
