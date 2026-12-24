// Static build for Netlify: copies the game, its art and the engine into
// dist/. Everything but online play runs in the browser; online tables are
// answered by netlify/functions/rooms.mjs.
// Usage: node tools/build-static.mjs [outDir]
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { precacheList, PUBLIC } from '../server/precache.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, process.argv[2] || 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const dir of PUBLIC) cpSync(join(root, dir), join(out, dir), { recursive: true, filter: (f) => !f.endsWith(`${dir}/debug`) });
// What the installed app (service worker) keeps for offline play.
writeFileSync(join(out, 'game', 'precache.json'), JSON.stringify(precacheList(out)));
// The game uses relative URLs, so it lives under /game/. The first version
// of the site lived under /client/: links and installed copies lead here.
mkdirSync(join(out, 'client'));
cpSync(join(root, 'server', 'retired-sw.js'), join(out, 'client', 'sw.js'));
writeFileSync(join(out, '_redirects'), '/  /game/  302\n/client/*  /game/  302\n');
console.log(`static build written to ${out}`);
