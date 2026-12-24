// The files an installed copy of the game keeps for offline play: the game,
// its art and the engine (not the debug pages), as paths relative to the
// game folder, where the service worker lives. Used by the server (which
// answers game/precache.json) and by the static build (which writes it).

import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** The folders that make up the game in the browser. */
export const PUBLIC = ['game', 'engine', 'art'];

export function precacheList(root) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name !== 'debug') walk(p);
      } else if (!name.startsWith('.') && name !== 'sw.js' && name !== 'precache.json') files.push(p);
    }
  };
  for (const dir of PUBLIC) walk(join(root, dir));
  const home = join(root, 'game');
  return ['./', ...files.map((f) => relative(home, f).split(sep).join('/')).map((f) => (f.startsWith('.') ? f : `./${f}`))];
}
