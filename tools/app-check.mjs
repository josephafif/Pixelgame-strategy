// The static build as an installed app: opens it, waits until the service
// worker has stored it, takes the network and the server away, and plays a
// turn. Usage: node tools/build-static.mjs && node tools/app-check.mjs [picture.png]
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TYPES } from '../server/static.js';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  ({ chromium } = await import('/opt/node22/lib/node_modules/playwright/index.mjs'));
}
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const missing = [];
const server = createServer((req, res) => {
  let u = req.url.split('?')[0];
  if (u.endsWith('/')) u += 'index.html';
  const f = join(dist, u);
  if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) {
    missing.push(u);
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' });
  return res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, r));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
const page = await ctx.newPage();
let bad = 0;
page.on('pageerror', (e) => { bad++; console.log(e.stack); });
const base = `http://localhost:${server.address().port}/game/`;
await page.goto(`${base}?sw=1`);
const want = JSON.parse(readFileSync(join(dist, 'game', 'precache.json'), 'utf8')).length;
// Installed and in charge of the page: only then is everything stored.
const stored = await page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  while (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 50));
  return (await (await caches.open('hearth-banner-v1')).keys()).filter((r) => r.url.startsWith(location.origin)).length;
});
if (stored < want) { bad++; console.log(`only ${stored} of ${want} files stored`); }
await ctx.setOffline(true);
server.close();
server.closeAllConnections();
await page.goto(`${base}?auto=1&seed=4&size=small`);
await page.waitForFunction(() => { const v = window.hearth?.view; return v?.pics?.size && !v.pool.flight.size && !v.pool.wanted.size; }, null, { timeout: 15000 });
const workers = await page.evaluate(() => window.hearth.view.pool.workers.length);
await page.click('#btn-end');
await page.waitForFunction(() => window.hearth.game.turn === 2 && !window.hearth.busy, null, { timeout: 15000 });
await page.waitForTimeout(500);
if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
if (!workers) { bad++; console.log('the paint workers did not start offline'); }
if (missing.length) { bad++; console.log('missing files', missing); }
console.log(`${want} files stored, offline game played to turn 2, ${workers} paint workers, ${bad} problems`);
await browser.close();
process.exit(bad ? 1 : 0);
