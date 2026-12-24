// Static file serving for the game, its art and the engine.

import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { precacheList, PUBLIC } from './precache.js';

export const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.md': 'text/markdown; charset=utf-8',
};

export function makeStaticHandler(root) {
  const base = resolve(root);
  return (req, res) => {
    let url;
    try {
      url = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const old = url.startsWith('/client/') && url !== '/client/sw.js';
    if (url === '/' || url === '/index.html' || old) {
      // The game uses relative URLs, so it must be served from /game/ (the first version lived in /client/).
      const q = (req.url || '').includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      res.writeHead(302, { Location: `/game/${q}` });
      res.end();
      return;
    }
    if (url.endsWith('/')) url += 'index.html';
    const rel = normalize(url).replace(/^([/\\])+/, '');
    if (rel.replace(/\\/g, '/') === 'game/precache.json') {
      // What the installed app keeps for offline play (the static build writes this file).
      const body = JSON.stringify(precacheList(base));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
      res.end(body);
      return;
    }
    const top = rel.split(/[/\\]/)[0];
    const retired = url === '/client/sw.js';
    if (!PUBLIC.includes(top) && !retired) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const file = retired ? join(base, 'server', 'retired-sw.js') : join(base, rel);
    if (!file.startsWith(base)) {
      res.writeHead(403);
      res.end();
      return;
    }
    let st;
    try {
      st = statSync(file);
    } catch {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    if (st.isDirectory()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    createReadStream(file).pipe(res);
  };
}
