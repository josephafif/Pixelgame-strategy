// Open Hearth & Banner in a browser, run a small script against it and take
// a picture. Usage:
//   node tools/hb-shot.mjs out.png [--q "auto=1&seed=3"] [--w 1280] [--h 800] [--touch] [--dpr 1] [--run file.mjs]
// The script file exports default async (page, shot) => {}.
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { makeStaticHandler } from '../server/static.js';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  ({ chromium } = await import('/opt/node22/lib/node_modules/playwright/index.mjs'));
}
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const out = args[0];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const server = createServer(makeStaticHandler(root));
await new Promise((r) => server.listen(0, r));
const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: Number(opt('w', 1280)), height: Number(opt('h', 800)) },
  deviceScaleFactor: Number(opt('dpr', 1)),
  hasTouch: args.includes('--touch'),
  isMobile: args.includes('--touch'),
});
const page = await ctx.newPage();
let bad = 0;
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load/.test(m.text())) { bad++; console.log('[page]', m.text()); } });
page.on('pageerror', (e) => { bad++; console.log('[pageerror]', e.stack || e.message); });
await page.goto(`http://localhost:${server.address().port}/game/?${opt('q', 'auto=1&seed=3')}`);
const settle = async (ms = 600) => {
  // Wait until every visible chunk is painted.
  await page.waitForFunction(() => { const v = window.hearth?.view; return !v || (v.pool.flight.size === 0 && v.pool.wanted.size === 0); }, null, { timeout: 60000 }).catch(() => console.log('still painting'));
  await page.waitForTimeout(ms);
};
await settle(1200);
const shot = async (name) => { await settle(250); await page.screenshot({ path: name }); };
const run = opt('run', '');
if (run) await (await import(pathToFileURL(resolve(run)).href)).default(page, shot, settle);
if (out && out !== '-') await shot(out);
await browser.close();
server.close();
process.exit(bad ? 1 : 0);
