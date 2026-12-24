import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeStore } from '../server/store.js';
import { PACE } from '../server/rooms.js';
import { replay } from '../engine/game/replay.js';
import { asker } from './helpers.js';

const opts = { name: 'Anna', people: 0, size: 'tiny', turns: 50, seats: 2, rivals: 1, pace: 'live' };

test('a table is set, joined, begun and played, and both see the same game', async () => {
  const ask = asker(makeStore());
  const a = await ask('', opts);
  assert.equal(a.status, 200);
  assert.match(a.code, /^[A-Z]{5}$/);
  const b = await ask(`/${a.code}`, { do: 'join', name: '<b>Bo</b>', people: 0 });
  assert.equal(b.status, 200);
  assert.equal(b.seats[1].name, 'bBo/b', 'no markup in names');
  assert.notEqual(b.seats[1].people, b.seats[0].people, 'two cannot lead the same people');
  assert.equal((await ask(`/${a.code}`, { do: 'join', name: 'Cy' })).status, 409, 'full');
  assert.equal((await ask(`/${a.code}`, { do: 'start', token: b.token })).status, 403);
  const s = await ask(`/${a.code}`, { do: 'start', token: a.token });
  assert.ok(s.started);
  assert.deepEqual(s.opts.players.map((p) => p.ai), [false, false, true]);
  // Nobody ever sees a token that is not theirs.
  const seen = JSON.stringify(await ask(`/${a.code}`));
  assert.ok(!seen.includes(a.token) && !seen.includes(b.token));

  const g = replay(s.opts, []);
  const cap = g.city(g.me.capital);
  const log = [];
  const hand = (...c) => {
    g.run(c);
    log.push({ c });
  };
  hand('buyUnit', cap.id, 'infantry');
  log.push({ c: ['endTurn'], h: g.hash(), k: 'x1' });
  const p = await ask(`/${a.code}`, { do: 'play', token: a.token, at: 0, log });
  assert.equal(p.v, 2);
  const late = await ask(`/${a.code}`, { do: 'play', token: b.token, at: 0, log: [{ c: ['endTurn'] }] });
  assert.equal(late.status, 409);
  assert.ok(late.moved);
  const now = await ask(`/${a.code}?v=1`);
  assert.equal(now.log.length, 1);
  assert.equal(now.log[0].p, 1, 'the server says who played');
  const full = await ask(`/${a.code}`);
  let lost = 0;
  const h = replay(full.opts, full.log, (ev) => {
    lost += ev.filter((e) => e.t === 'desync').length;
  });
  assert.equal(lost, 0);
  assert.equal(h.me.id, 2);
  assert.equal(h.unitsOf(1).length, 2);
});

test('somebody who is away can be played for, but not at once', async () => {
  const ask = asker(makeStore());
  const t0 = 1e12;
  const a = await ask('', opts, t0);
  const b = await ask(`/${a.code}`, { do: 'join', name: 'Bo' }, t0);
  await ask(`/${a.code}`, { do: 'start', token: a.token }, t0);
  assert.equal((await ask(`/${a.code}`, { do: 'skip', token: b.token, at: 0 }, t0 + 1000)).status, 409);
  const ok = await ask(`/${a.code}`, { do: 'skip', token: b.token, at: 0 }, t0 + PACE.live + 1);
  assert.equal(ok.status, 200);
  const r = await ask(`/${a.code}`);
  const g = replay(r.opts, r.log);
  assert.equal(g.me.id, 2);
  assert.equal(g.player(1).ai, false, 'Anna still leads her people');
  await ask(`/${a.code}`, { do: 'leave', token: a.token });
  const r2 = await ask(`/${a.code}`);
  assert.equal(replay(r2.opts, r2.log).player(1).ai, true);
});

test('nonsense is refused', async () => {
  const ask = asker(makeStore());
  const a = await ask('', { ...opts, seats: 99, size: 'enormous', rivals: -4 });
  assert.equal(a.set.seats, 8);
  assert.equal(a.set.size, 'small');
  assert.equal((await ask('/QQQQQ')).status, 404);
  assert.equal((await ask('/nope!')).status, 404);
  assert.equal((await ask('', '{broken')).status, 400);
  assert.equal((await ask(`/${a.code}`, { do: 'start' })).status, 403);
  await ask(`/${a.code}`, { do: 'start', token: a.token });
  for (const log of [[], 'x', [{ c: [] }], [{ c: [{}] }], [{ c: ['move', null] }], [null]]) {
    assert.equal((await ask(`/${a.code}`, { do: 'play', token: a.token, at: 0, log })).status, 400);
  }
  assert.equal((await ask(`/${a.code}`, { do: 'play', token: a.token, at: 0, log: [{ c: ['x'.repeat(70000)] }] })).status, 413);
});

test('two who write at the same moment both get their way or are told', async () => {
  const ask = asker(makeStore());
  const a = await ask('', { ...opts, seats: 6, rivals: 0 });
  const all = await Promise.all(['B', 'C', 'D', 'E', 'F', 'G'].map((name) => ask(`/${a.code}`, { do: 'join', name })));
  const now = await ask(`/${a.code}`);
  assert.equal(now.seats.length, 1 + all.filter((r) => r.status === 200).length);
  assert.ok(now.seats.length <= 6);
  assert.equal(new Set(now.seats.map((s) => s.people)).size, now.seats.length);
});

test('tables on disk outlive the server', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hb-'));
  try {
    const a = await asker(makeStore(dir))('', opts);
    const again = await asker(makeStore(dir))(`/${a.code}`);
    assert.equal(again.seats[0].name, 'Anna');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
