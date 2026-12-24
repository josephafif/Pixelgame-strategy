// The Netlify function against Netlify's own local blob server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { BlobsServer } = await import('@netlify/blobs/server').catch(() => ({}));

test('tables work on Netlify Blobs', { skip: !BlobsServer && 'run npm install first' }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'hb-blobs-'));
  const blobs = new BlobsServer({ directory, token: 'local' });
  const { port } = await blobs.start();
  const url = `http://localhost:${port}`;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, siteID: 'site', token: 'local' })).toString('base64');
  try {
    const { default: handler, config } = await import('../netlify/functions/rooms.mjs');
    assert.ok(config.path.length);
    const ask = async (path, body) => {
      const r = await handler(new Request(`https://x/api/rooms${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}));
      return { status: r.status, ...(await r.json()) };
    };
    assert.equal((await ask('')).ok, true);
    assert.equal((await ask('/QQQQQ')).status, 404);
    const a = await ask('', { name: 'Anna', seats: 2, size: 'tiny', people: 0 });
    assert.equal(a.status, 200);
    const b = await ask(`/${a.code}`, { do: 'join', name: 'Bo' });
    assert.equal(b.status, 200);
    assert.equal((await ask(`/${a.code}`, { do: 'start', token: a.token })).started, true);
    assert.equal((await ask(`/${a.code}`, { do: 'play', token: a.token, at: 0, log: [{ c: ['endTurn'] }] })).v, 1);
    assert.equal((await ask(`/${a.code}`, { do: 'play', token: b.token, at: 0, log: [{ c: ['endTurn'] }] })).status, 409);
    assert.equal((await ask(`/${a.code}?v=0`)).log.length, 1);
  } finally {
    delete process.env.NETLIFY_BLOBS_CONTEXT;
    await blobs.stop();
    rmSync(directory, { recursive: true, force: true });
  }
});
