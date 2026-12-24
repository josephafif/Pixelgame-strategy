import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame, GameError } from '../engine/game/game.js';
import { CITY_SPACING, T, UNIT_CLASSES, TECHS, techsNeeded, isWater } from '../engine/game/defs.js';
import { installAI } from '../engine/game/ai.js';
import { computers, applyEntry, drain, replay } from '../engine/game/replay.js';
import { reachable } from '../engine/game/path.js';
import { dist, preview } from '../engine/game/combat.js';
import { newGame, selfPlay } from './helpers.js';

/** What must hold in any state of any game. */
function sound(g) {
  const at = new Set();
  for (const u of g.units) {
    const i = u.y * g.W + u.x;
    assert.ok(g.inside(u.x, u.y), 'units stay on the map');
    assert.ok(!at.has(i), `two units on ${u.x},${u.y} in turn ${g.turn}`);
    at.add(i);
    assert.ok(u.hp > 0 && u.hp <= u.maxHp, `health ${u.hp}/${u.maxHp}`);
    assert.ok(g.player(u.owner)?.alive, 'units of the living only');
    if (UNIT_CLASSES[u.cls].naval) assert.ok(isWater(g.terrain[i]) || g.cityAt(i), 'ships keep to the water');
  }
  const cities = g.cities.filter((c) => c.alive);
  for (const [k, a] of cities.entries()) {
    assert.ok(a.size >= 1);
    for (const b of cities.slice(k + 1)) assert.ok(dist(a, b) >= Math.min(CITY_SPACING, 4), `${a.name} and ${b.name} too close`);
    assert.equal(g.owner[a.y * g.W + a.x], a.owner, `${a.name} stands on its people's land`);
  }
  for (const p of g.players) {
    assert.ok(Number.isInteger(p.coins) && p.coins >= 0, `${p.name} has ${p.coins} coins`);
    for (const q of g.players) if (p !== q) assert.equal(p.rel[q.id], q.rel[p.id], 'war and peace are mutual');
  }
  for (let i = 0; i < g.owner.length; i++) if (g.imp[i]) assert.notEqual(g.terrain[i], T.PEAK);
}

test('games played by the computer stay sound, end, and move through the ages', () => {
  const g = newGame({ seed: 11, size: 'small', turns: 80, players: [0, 1, 2, 3].map((k) => ({ people: k, ai: true })) });
  let turn = 0;
  for (const ev of computers(g)) {
    void ev;
    if (g.turn !== turn) {
      turn = g.turn;
      sound(g);
    }
  }
  assert.ok(g.over);
  assert.ok(g.player(g.over.winner));
  assert.ok(Math.max(...g.players.map((p) => p.age)) >= 5, 'somebody reaches the industrial age');
  assert.ok(g.cities.some((c) => c.alive && c.size >= 6), 'towns grow');
});

test('the same seed gives the same game, and a saved one goes on just the same', () => {
  const a = selfPlay({ seed: 7, until: 30 });
  const b = selfPlay({ seed: 7, until: 30 });
  assert.equal(a.hash(), b.hash());
  assert.notEqual(a.hash(), selfPlay({ seed: 8, until: 30 }).hash());
  const c = loadGame(JSON.stringify(b));
  installAI(c);
  assert.equal(c.hash(), b.hash());
  const on = (g) => {
    for (let k = 0; k < 24 && !g.over; k++) {
      const p = g.current;
      for (const ev of computers(g)) {
        void ev;
        if (g.current !== p) break;
      }
    }
    return g.hash();
  };
  assert.equal(on(c), on(a));
});

test('a game is the same when played again from its log', () => {
  const opts = { seed: 21, size: 'small', turns: 50, players: [{ people: 0 }, { people: 2, ai: true }, { people: 4 }] };
  const g = replay(opts, []);
  const log = [];
  const say = (e) => {
    log.push(e);
    drain(applyEntry(g, e));
  };
  for (let k = 0; k < 24 && !g.over; k++) {
    const p = g.me;
    for (const u of g.unitsOf(p.id)) {
      const spot = [...reachable(g, u)].filter(([, r]) => r.end).map(([i]) => i).sort((a, b) => b - a)[k % 3];
      if (spot !== undefined) say({ p: p.id, c: ['move', u.id, spot % g.W, Math.floor(spot / g.W)] });
    }
    const t = TECHS.find((q) => g.canResearch(p.id, q.key) && g.techCost(p.id, q.key) <= p.coins);
    if (t) say({ p: p.id, c: ['research', t.key] });
    else if (p.capital) say({ p: p.id, c: ['buyUnit', p.capital, 'infantry'] });
    for (const c of g.citiesOf(p.id)) if (c.choice) say({ p: p.id, c: ['chooseReward', c.id, c.choice[1]] });
    // Some of these are not allowed: they must change nothing, here as there.
    say({ p: p.id === 1 ? 3 : 1, c: ['endTurn'] });
    say({ p: p.id, c: ['move', 99999, 1, 1] });
    if (k === 9) say({ skip: 1 });
    else say({ p: p.id, c: ['endTurn'], h: g.hash() });
    if (k === 15) say({ p: 3, leave: 1 });
  }
  let lost = 0;
  const h = replay(opts, JSON.parse(JSON.stringify(log)), (ev) => {
    lost += ev.filter((e) => e.t === 'desync').length;
  });
  assert.equal(lost, 0);
  assert.equal(h.hash(), g.hash());
  assert.ok(g.turn > 8);
  sound(g);
});

test('a city trains one unit a turn, and a guarded one musters outside', () => {
  const g = newGame();
  const p = g.me;
  const c = g.city(p.capital);
  p.coins = 100;
  assert.ok(g.unitAt(c.x, c.y), 'the first unit stands in the capital');
  const [e] = g.buyUnit(c.id, 'infantry');
  const u = g.unit(e.unit);
  assert.equal(dist(u, c), 1);
  assert.throws(() => g.buyUnit(c.id, 'infantry'), GameError);
  g.endTurn();
  g.endTurn();
  g.buyUnit(c.id, 'infantry');
});

test('only what is allowed can be asked for', () => {
  const g = newGame();
  for (const c of [['constructor'], ['addUnit', 1, 'infantry', 3, 3], ['setup'], ['handOver', 2], ['move', { x: 1 }, 2, 3], ['__proto__']]) assert.throws(() => g.run(c), GameError);
  const c = g.city(g.player(2).capital);
  c.choice = ['craftsmen', 'watch'];
  assert.throws(() => g.run(['chooseReward', c.id, 'watch', true]), GameError, 'not in another people\'s city');
});

test('four pieces of knowledge open the Bronze Age', () => {
  const g = newGame();
  const p = g.me;
  p.coins = 10000;
  const age = [];
  while (p.age === 0) {
    const t = TECHS.find((q) => q.age === 0 && g.canResearch(p.id, q.key));
    age.push(...g.research(t.key));
  }
  assert.ok(age.some((e) => e.t === 'age' && e.age === 1));
  assert.ok(TECHS.filter((t) => t.age === 0 && p.techs.includes(t.key)).length >= techsNeeded(0));
});

test('a battle goes as the preview said', () => {
  const g = newGame({ size: 'small' });
  const c = g.city(g.me.capital);
  g.me.rel[2] = 'war';
  g.player(2).rel[1] = 'war';
  const u = g.unitAt(c.x, c.y);
  const i = g.musterTile(c);
  const b = g.addUnit(2, 'infantry', i % g.W, Math.floor(i / g.W), 0);
  Object.assign(u, { mp: 1, acted: false, moved: false });
  const said = preview(g, u, b);
  const hp = b.hp;
  g.attack(u.id, b.x, b.y);
  assert.equal(hp - b.hp, Math.min(hp, said.dmg));
});

test('peace needs both, and war is felt by both', () => {
  const g = newGame();
  g.declareWar(2);
  assert.equal(g.player(2).rel[1], 'war');
  assert.equal(g.offerPeace(2)[0].t, 'peace-offer');
  assert.equal(g.me.rel[2], 'war');
  g.endTurn();
  g.answerPeace(1, true);
  assert.equal(g.player(1).rel[2], 'peace');
  assert.equal(g.player(2).rel[1], 'peace');
});
