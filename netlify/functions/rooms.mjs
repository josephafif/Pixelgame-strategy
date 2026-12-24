// Online tables on Netlify: the shared handler with Netlify Blobs as storage.
import { getStore } from '@netlify/blobs';
import { handleRooms } from '../../server/rooms.js';

const KEEP = 45 * 24 * 3600e3; // a table nobody has touched for this long is cleared away

function tables() {
  const blobs = getStore({ name: 'tables', consistency: 'strong' });
  return {
    async get(key) {
      const r = await blobs.getWithMetadata(key, { type: 'json' });
      return r && { data: r.data, etag: r.etag };
    },
    async set(key, data, etag) {
      const r = await blobs.setJSON(key, data, { metadata: { at: data.at }, ...(etag ? { onlyIfMatch: etag } : { onlyIfNew: true }) });
      return r.modified;
    },
    /** Now and then, look at a handful of tables and clear the forgotten ones. */
    async sweep(now) {
      if (Math.random() > 0.1) return;
      const { blobs: all } = await blobs.list();
      const start = Math.floor(Math.random() * all.length);
      for (const { key } of all.slice(start, start + 12)) {
        const m = await blobs.getMetadata(key);
        if (m && now - (m.metadata?.at || 0) > KEEP) await blobs.delete(key);
      }
    },
  };
}

export default (request) => handleRooms(request, tables());

export const config = { path: ['/api/rooms', '/api/rooms/:code'] };
