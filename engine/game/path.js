// Where a unit can go this turn. Movement points are spent per tile by
// terrain (roads cheaper); stepping next to an enemy stops you (zone of
// control); land units take to boats on coastal water once their people
// know Sailing (the step aboard, and the step ashore, end the move); open
// ocean needs Navigation. Land of a people you are at peace with is closed.

import { MinHeap } from '../core/heap.js';
import { T, TERRAIN, isWater, UNIT_CLASSES } from './defs.js';
import { D8 } from './map.js';

/** Movement points of a unit at the start of its turn. */
export function unitMoves(g, u) {
  const c = UNIT_CLASSES[u.cls];
  const p = g.player(u.owner);
  if (u.embarked && !c.naval) return embarkedMoves(p);
  let m = c.move;
  if (u.cls === 'cavalry' && p.techs.includes('combustion')) m += 1;
  if (c.naval && p.techs.includes('navigation')) m += 1;
  return m;
}

function embarkedMoves(p) {
  return 2 + (p.techs.includes('navigation') ? 1 : 0) + (p.techs.includes('exploration') ? 1 : 0);
}

/**
 * Tiles a unit can reach now: Map(tileIndex -> { cost, from, end }) where
 * `from` is the previous tile on the cheapest route and `end` says whether
 * it may stop there (it may pass through its own people's units).
 */
export function reachable(g, u) {
  const out = new Map();
  if (u.mp <= 0) return out;
  const { W, H, terrain } = g;
  const p = g.player(u.owner);
  const cls = UNIT_CLASSES[u.cls];
  const naval = !!cls.naval;
  const sail = p.techs.includes('sailing');
  const deep = p.techs.includes('navigation');
  const roads = p.techs.includes('wheel');
  const rail = p.techs.includes('railways');
  const bridges = p.techs.includes('engineering');
  const start = u.y * W + u.x;
  // A unit caught inside a land that has just closed (peace) may walk out of it.
  const caught = g.owner[start];
  const unitAt = g.unitGrid();
  const enemyNear = g.zocGrid(u.owner);
  const full = u.mp;
  const best = new Map([[start, 0]]);
  const from = new Map([[start, -1]]);
  const heap = new MinHeap();
  heap.push(start, 0);
  const done = new Set();
  while (heap.size) {
    const cur = heap.pop();
    if (done.has(cur)) continue;
    done.add(cur);
    const spent = best.get(cur);
    // Zone of control: a unit that steps next to an enemy stops there.
    if (cur !== start && enemyNear[cur]) continue;
    const cx = cur % W;
    const cy = (cur / W) | 0;
    const curWater = isWater(terrain[cur]) && !g.cityAt(cur);
    for (const [dx, dy] of D8) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      const t = terrain[ni];
      const city = g.cityAt(ni);
      const water = isWater(t) && !city;
      // Closed borders of peoples at peace.
      const own = g.owner[ni];
      if (own && own !== u.owner && own !== caught && !g.atWar(u.owner, own) && !(city && city.owner === 0)) continue;
      if (city && city.owner && city.owner !== u.owner && !g.atWar(u.owner, city.owner)) continue;
      let cost;
      let stop = false;
      if (naval) {
        if (!water && !(city && city.owner === u.owner)) continue;
        if (t === T.OCEAN && !deep) continue;
        cost = 1;
      } else if (water) {
        if (!sail) continue;
        if (t === T.OCEAN && !deep) continue;
        if (!curWater) {
          cost = full; // stepping aboard ends the move
          stop = true;
        } else cost = 1;
      } else {
        if (t === T.PEAK) continue;
        cost = TERRAIN[t].move;
        if (t === T.RIVER && bridges) cost = 1;
        if (roads && g.road[cur] && g.road[ni]) cost = rail ? 1 / 3 : 0.5;
        if (curWater) {
          cost = full; // landing ends the move
          stop = true;
        }
      }
      const occupant = unitAt.get(ni);
      if (occupant && occupant.owner !== u.owner) continue; // enemies block (attack them instead)
      // Enemy or neutral cities: only empty ones can be entered (to take them).
      if (city && city.owner !== u.owner && occupant) continue;
      let next = spent + cost;
      // A unit may always take one step from where it stands.
      if (next > full) {
        if (cur === start) next = full;
        else continue;
      }
      if (best.has(ni) && best.get(ni) <= next) continue;
      best.set(ni, next);
      from.set(ni, cur);
      if (!stop) heap.push(ni, next);
      else done.add(ni);
    }
  }
  for (const [i, cost] of best) {
    if (i === start) continue;
    const occ = unitAt.get(i);
    out.set(i, { cost, from: from.get(i), end: !occ });
  }
  return out;
}

/** The route (tile indices, start excluded) to tile `to` from a reachable map. */
export function routeTo(reach, to) {
  const path = [];
  let c = to;
  while (c !== undefined && c !== -1 && reach.has(c)) {
    path.push(c);
    c = reach.get(c).from;
  }
  return path.reverse();
}

/** Movement points left after reaching tile i (or 0 if it ended the move). */
export function mpAfter(g, u, reach, i) {
  const r = reach.get(i);
  if (!r) return 0;
  if (g.zocGrid(u.owner)[i]) return 0;
  return Math.max(0, u.mp - r.cost);
}

export { embarkedMoves };
