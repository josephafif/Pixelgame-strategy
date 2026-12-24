// Two browsers play the same online table against each other: set a table,
// join by link, take turns, lose the connection, come back. Fails if the two
// games ever differ. Usage: node tools/online-check.mjs [turns] [pictureDir] [--at https://a.live.site]
import { makeServer } from '../server/index.js';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  ({ chromium } = await import('/opt/node22/lib/node_modules/playwright/index.mjs'));
}
const turns = Number(process.argv[2] || 4);
const pics = process.argv[3];
const live = process.argv.includes('--at') ? process.argv[process.argv.indexOf('--at') + 1] : '';
const server = live ? null : makeServer();
if (server) await new Promise((r) => server.listen(0, r));
const base = live || `http://localhost:${server.address().port}`;
const proxy = live && process.env.HTTPS_PROXY;
const browser = await chromium.launch(proxy ? { proxy: { server: proxy } } : {});
let bad = 0;
const open = async (name, path) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { bad++; console.log(`[${name}]`, e.stack || e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load/.test(m.text())) { bad++; console.log(`[${name}]`, m.text()); } });
  await page.goto(base + path);
  await page.evaluate(() => { window.hearth.fast = true; });
  return { ctx, page, name };
};
const shot = (p, f) => pics && p.page.screenshot({ path: `${pics}/${f}.png` });
const until = (p, fn, arg) => p.page.waitForFunction(fn, arg, { timeout: 25000, polling: 100 });
const hash = (p) => p.page.evaluate(() => [window.hearth.game.hash(), window.hearth.game.turn, window.hearth.game.me.id, window.hearth.online.v]);

const a = await open('Anna', '/');
await a.page.click('#btn-online');
await a.page.fill('#on-name', 'Anna');
await shot(a, 'on1');
await a.page.click('[data-make]');
await shot(a, 'on2');
await a.page.click('[data-go]');
const code = await a.page.locator('.code').innerText();
const b = await open('Bo', `/?table=${code}`);
await b.page.fill('#on-name', 'Bo');
await b.page.click('[data-join]');
await b.page.waitForSelector('.code');
await a.page.waitForFunction(() => document.querySelectorAll('#online .pl:not(.empty)').length === 2);
await shot(a, 'on3');
await a.page.click('[data-start]');
for (const p of [a, b]) await until(p, () => window.hearth.online && !window.hearth.busy);
const pid = { Anna: 1, Bo: 2 };

for (let t = 0; t < turns; t++) {
  for (const p of [a, b]) {
    await until(p, (id) => { const h = window.hearth; return !h.busy && h.game.me.id === id && h.online.mine; }, pid[p.name]);
    if (t === 0 && p === a) await b.page.waitForTimeout(300).then(() => shot(b, 'on4'));
    // Close whatever asks a question, train a unit, march somewhere, learn something.
    await p.page.evaluate(async () => {
      const h = window.hearth;
      const { reachable } = await import('../engine/game/path.js');
      for (let k = 0; k < 8 && !document.getElementById('modal-back').hidden; k++) {
        document.querySelector('#modal [data-m]').click();
        await new Promise((r) => setTimeout(r, 250));
        while (h.busy) await new Promise((r) => setTimeout(r, 30));
      }
      const g = h.game;
      const me = g.me;
      for (const u of g.unitsOf(me.id)) {
        const to = [...reachable(g, u)].filter(([, r]) => r.end).map(([i]) => i);
        const i = to[(u.id * 7 + g.turn) % (to.length || 1)];
        if (i !== undefined) await h.act((q) => q.move(u.id, i % g.W, Math.floor(i / g.W)));
      }
      const t = me.techs.length < 4 && ['forestry', 'hunting', 'mining', 'archery', 'pottery', 'fishing'].find((k) => { try { return g.canResearch(me.id, k) && g.techCost(me.id, k) <= me.coins; } catch { return false; } });
      if (t) await h.act((q) => q.research(t));
      else if (me.capital && me.coins >= 4) await h.act((q) => q.buyUnit(me.capital, 'infantry'));
    });
    if (t === 1 && p === a) {
      // The line drops while the turn is handed in, and comes back.
      await a.ctx.setOffline(true);
      await a.page.click('#btn-end');
      await a.page.waitForTimeout(600);
      if (!(await a.page.evaluate(() => window.hearth.online.offline))) { bad++; console.log('did not notice the lost line'); }
      await a.ctx.setOffline(false);
    } else await p.page.click('#btn-end');
  }
  // Bo closes the game and comes back.
  if (t === 1) {
    await b.page.waitForFunction(() => !window.hearth.online.out.length && !window.hearth.online.sending);
    await b.page.goto(`${base}/game/`);
    await b.page.click('#btn-online');
    await b.page.click(`[data-open="${code}"]`);
    await until(b, () => window.hearth.online && !window.hearth.busy);
  }
}
await until(a, (id) => { const h = window.hearth; return !h.busy && h.game.me.id === id; }, 1);
await until(b, () => !window.hearth.busy && window.hearth.game.me.id === 1);
await shot(b, 'on5');
const [ha, hb] = [await hash(a), await hash(b)];
console.log('Anna', ha.join(' '), '| Bo', hb.join(' '));
if (ha[0] !== hb[0]) { bad++; console.log('the two games differ'); }
await browser.close();
server?.close();
console.log(bad ? `${bad} problems` : 'the two games agree');
process.exit(bad ? 1 : 0);
