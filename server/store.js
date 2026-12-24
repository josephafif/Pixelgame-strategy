// Tables kept in memory, and in a folder of JSON files if one is given, for
// the Node server.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KEEP = 45 * 24 * 3600e3;

export function makeStore(dir = null) {
  const all = new Map(); // code → { text, etag }
  let n = 0;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) {
      if (!/^[A-Z]{5}\.json$/.test(f)) continue;
      const text = readFileSync(join(dir, f), 'utf8');
      try {
        JSON.parse(text);
        all.set(f.slice(0, 5), { text, etag: String(++n) });
      } catch {
        // a half-written file: leave it for a person to look at
      }
    }
  }
  return {
    async get(key) {
      const r = all.get(key);
      return r ? { data: JSON.parse(r.text), etag: r.etag } : null;
    },
    async set(key, data, etag) {
      const was = all.get(key);
      if (etag ? was?.etag !== etag : was) return false;
      const text = JSON.stringify(data);
      all.set(key, { text, etag: String(++n) });
      if (dir) {
        const tmp = join(dir, `${key}.tmp`);
        writeFileSync(tmp, text);
        renameSync(tmp, join(dir, `${key}.json`));
      }
      return true;
    },
    async sweep(now) {
      for (const [key, r] of all) {
        if (now - JSON.parse(r.text).at <= KEEP) continue;
        all.delete(key);
        if (dir) rmSync(join(dir, `${key}.json`), { force: true });
      }
    },
  };
}
