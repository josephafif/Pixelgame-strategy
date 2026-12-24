// The game's own server: the pages, and online tables under /api/rooms.
// Usage: node server/index.js [--port 8080] [--saves saves]
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeStaticHandler } from './static.js';
import { handleRooms } from './rooms.js';
import { makeStore } from './store.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function makeServer({ saves = null } = {}) {
  const pages = makeStaticHandler(root);
  const store = makeStore(saves);
  return createServer(async (req, res) => {
    if (!/^\/api\/rooms(\/|\?|$)/.test(req.url || '')) return pages(req, res);
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 256 * 1024) break;
        chunks.push(c);
      }
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
      const answer = await handleRooms(new Request(`http://localhost${req.url}`, { method: req.method, body }), store);
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      res.end(Buffer.from(await answer.arrayBuffer()));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"error":"Something went wrong."}');
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const opt = (k, d) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
  const port = Number(opt('port', process.env.PORT || 8080));
  makeServer({ saves: resolve(root, opt('saves', 'saves')) }).listen(port, () => console.log(`Hearth & Banner on http://localhost:${port}/`));
}
