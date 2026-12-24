// Computer players. Each turn an AI people weighs war and peace, spends its
// coins where they pay back best (land, techs, buildings, soldiers,
// settlers, wonders), then moves every unit: strike where the exchange is
// good, take empty cities and villages, march on targets, guard home.
//
// aiSteps() yields after every action so the screen can show each one.

import { UNIT_CLASSES, BUILDINGS, WONDERS, IMPROVEMENTS, IMP, TECHS, TECH, T, isWater, TERRAIN, RES, tierMult, CITY_SPACING, techsNeeded, workers } from './defs.js';
import { reachable } from './path.js';
import { canAttack, preview, dist } from './combat.js';
import { D8, canHoldCity } from './map.js';
import { MinHeap } from '../core/heap.js';

/** Give a game the AI's choices for rewards and peace offers. */
export function installAI(g) {
  g.aiPick = pickReward;
  g.acceptPeace = acceptPeace;
}

function personality(g, p) {
  // Fixed per people and game: how warlike, how fond of building.
  const h = (Math.imul(g.seed ^ (p.id * 0x9e3779b1), 2654435761) >>> 0) / 4294967296;
  return { war: 0.35 + h * 0.55, build: 1.2 - h * 0.4 };
}

function pickReward(g, c, opts) {
  const threat = threatAt(g, c.owner, c.x, c.y, 4);
  const military = ['watch', 'recruits', 'garrison', 'palisade', 'drill'];
  if (threat > 0) return opts.find((o) => military.includes(o)) || opts[0];
  return opts.find((o) => !military.includes(o)) || opts[0];
}

function acceptPeace(g, ai, other) {
  const mine = strength(g, ai.id);
  const theirs = strength(g, other.id);
  const since = (ai.warSince || {})[other.id] ?? g.turn;
  return g.turn - since >= 5 && (mine < theirs * 1.1 || ai.coins < 5);
}

/** Military strength of a people. */
export function strength(g, pid) {
  let s = 0;
  for (const u of g.units) {
    if (u.owner !== pid) continue;
    const c = UNIT_CLASSES[u.cls];
    if (c.settler) continue;
    s += (c.atk + c.def) * tierMult(u.age) * (u.hp / u.maxHp);
  }
  return s;
}

/** Enemy power within r tiles of (x, y). */
function threatAt(g, pid, x, y, r) {
  let s = 0;
  for (const u of g.units) {
    if (u.owner === pid || !g.atWar(pid, u.owner)) continue;
    const c = UNIT_CLASSES[u.cls];
    if (c.settler) continue;
    if (Math.max(Math.abs(u.x - x), Math.abs(u.y - y)) <= r) s += (c.atk + c.def) * tierMult(u.age) * (u.hp / u.maxHp);
  }
  return s;
}

// ---------------------------------------------------------------------------
// The turn

export function* aiSteps(g) {
  const p = g.me;
  if (!p.ai || g.over) return;
  const P = personality(g, p);
  const memo = { fields: new Map(), claimed: new Set() };
  const dip = diplomacy(g, p, P);
  if (dip.length) yield dip;
  // Spend coins, moving units in between so freshly bought ones can act next turn.
  let guard = 0;
  while (guard++ < 30) {
    const ev = spend(g, p, P, memo);
    if (!ev) break;
    yield ev;
  }
  // Units: ranged and siege first, then horse, then foot, then settlers.
  const order = { siege: 0, archer: 1, ship: 2, cavalry: 3, infantry: 4, settler: 5 };
  const units = g.unitsOf(p.id).slice().sort((a, b) => order[a.cls] - order[b.cls]);
  for (const u of units) {
    if (!g.units.includes(u)) continue;
    let steps = 0;
    while (steps++ < 3 && g.units.includes(u) && !g.over) {
      const ev = act(g, p, u, memo);
      if (!ev || !ev.length) break;
      yield ev;
    }
  }
  // A last round of spending (soldiers for threatened cities).
  guard = 0;
  while (guard++ < 10) {
    const ev = spend(g, p, P, memo, true);
    if (!ev) break;
    yield ev;
  }
}

/** Run a whole AI turn at once (headless). */
export function aiTurn(g) {
  const all = [];
  for (const ev of aiSteps(g)) all.push(...ev);
  return all;
}

// ---------------------------------------------------------------------------
// War and peace

function diplomacy(g, p, P) {
  const ev = [];
  p.warSince ||= {};
  const mine = strength(g, p.id);
  const atWar = g.players.filter((q) => q.alive && q !== p && p.rel[q.id] === 'war');
  // Make peace when a war goes badly or drags on.
  for (const q of atWar) {
    const since = p.warSince[q.id] ?? g.turn;
    const theirs = strength(g, q.id);
    if (g.turn - since >= 8 && (mine < theirs * 0.8 || g.turn - since >= 20) && (q.ai ? acceptPeace(g, q, p) : g.turn - (p.asked?.[q.id] ?? -99) >= 5)) {
      ev.push(...g.offerPeace(q.id));
      if (!q.ai) {
        // A person answers in their own time.
        (p.asked ||= {})[q.id] = g.turn;
        continue;
      }
      p.lastPeace = g.turn;
      q.lastPeace = g.turn;
    }
  }
  if (g.turn < 8 + (p.difficulty === 'easy' ? 10 : p.difficulty === 'hard' || p.difficulty === 'brutal' ? -3 : 2)) return ev;
  if (atWar.length >= 2) return ev;
  // A people at war rests between wars for a while.
  if (g.turn - (p.lastPeace || -99) < 6) return ev;
  // Pick on a neighbour that is weaker near our border.
  let best = null;
  let bs = 0;
  for (const q of g.players) {
    if (!q.alive || q === p || p.rel[q.id] === 'war') continue;
    const d = nearestCityDist(g, p.id, q.id);
    if (d > 12) continue;
    const ratio = mine / Math.max(1, strength(g, q.id));
    const busy = g.players.some((o) => o.alive && o !== q && o !== p && q.rel[o.id] === 'war') ? 1.25 : 1;
    const s = ratio * P.war * busy * (1.5 - d / 20) * (q.ai ? 1 : p.difficulty === 'easy' ? 0.6 : 0.95);
    if (s > bs) {
      bs = s;
      best = q;
    }
  }
  if (best && bs > 1.05 && mine > 8) {
    ev.push(...g.declareWar(best.id));
    p.warSince[best.id] = g.turn;
    best.warSince ||= {};
    best.warSince[p.id] = g.turn;
  }
  return ev;
}

function nearestCityDist(g, a, b) {
  let d = Infinity;
  for (const c of g.citiesOf(a)) for (const o of g.citiesOf(b)) d = Math.min(d, dist(c, o));
  return d;
}

// ---------------------------------------------------------------------------
// Spending

function spend(g, p, P, memo, late = false) {
  const opts = [];
  const cities = g.citiesOf(p.id);
  const atWar = g.players.some((q) => q.alive && q !== p && p.rel[q.id] === 'war');
  const reserve = atWar && !late ? 3 : 0;
  // Military need: threatened cities, war, villages to take.
  const unitsN = g.unitsOf(p.id).filter((u) => !UNIT_CLASSES[u.cls].settler).length;
  for (const c of cities) {
    const threat = threatAt(g, p.id, c.x, c.y, 4);
    const defender = g.unitAt(c.x, c.y);
    let need = threat > 0 ? 3 + threat / 4 : 0;
    if (atWar) need += 1.2;
    if (unitsN < cities.length) need += 1.5;
    if (unitsN < 2 + cities.length * 0.8) need += 0.8;
    const upkeep = g.upkeepOf(p.id);
    if (upkeep > 0 && threat <= 0) need *= 0.4;
    // An army in proportion to the realm.
    if (unitsN >= cities.length * (atWar ? 2.5 : 1.5) + 3 && threat <= 0) need = 0;
    if (!defender && need > 0) {
      for (const cls of ['infantry', 'archer', 'cavalry', 'siege']) {
        const def = UNIT_CLASSES[cls];
        if (def.tech && !p.techs.includes(def.tech)) continue;
        const cost = g.unitPrice(c, cls);
        let v = need * (cls === 'infantry' ? 1.0 : cls === 'archer' ? 1.05 : cls === 'cavalry' ? 1.1 : atWar ? 1.15 : 0.3);
        if (cls === 'siege') v = atWar ? need * (1.2 + 0.25 * siegeShortage(g, p)) : 0;
        opts.push({ v: v / cost, cost, run: () => g.buyUnit(c.id, cls) });
      }
    }
  }
  // Expansion: villages left to take, or room for settlers.
  const villages = g.cities.filter((c) => c.village && c.alive).length;
  const wagons = g.unitsOf(p.id).filter((u) => UNIT_CLASSES[u.cls].settler).length;
  if (!late && villages < 3 && wagons < 1 + (cities.length > 4 ? 1 : 0) && cities.length < 12) {
    for (const c of cities) {
      if (g.unitAt(c.x, c.y)) continue;
      const site = bestSite(g, p.id, c);
      if (site < 0) continue;
      const cost = g.unitPrice(c, 'settler');
      opts.push({ v: (1.6 * P.build) / cost, cost, run: () => g.buyUnit(c.id, 'settler') });
      break;
    }
  }
  // Village hunters: a cheap unit when villages are near and nobody is going.
  if (!late && villages > 0 && unitsN < cities.length + 2) {
    for (const c of cities) {
      if (g.unitAt(c.x, c.y)) continue;
      const near = g.cities.some((v) => v.village && v.alive && dist(v, c) <= 8);
      if (near) {
        const cls = p.techs.includes('riding') ? 'cavalry' : 'infantry';
        const cost = g.unitPrice(c, cls);
        opts.push({ v: 1.5 / cost, cost, run: () => g.buyUnit(c.id, cls) });
        break;
      }
    }
  }
  // Land improvements.
  for (const c of cities) {
    const need = 1 + 1 / (1 + c.size * 0.3);
    const spare = workers(c.size) - g.improvedCount(c) - countPending(g, c);
    if (spare <= 0) continue;
    for (const i of g.tilesOf(c)) {
      if (g.imp[i] || g.pending[i] || g.cityAt(i)) continue;
      for (let k = 1; k < IMPROVEMENTS.length; k++) {
        if (g.canImprove(p.id, i, k)) continue;
        const def = IMPROVEMENTS[k];
        const t = g.terrain[i];
        let growth = def.growth;
        let coin = def.coin;
        if (k === IMP.FARM && (t === T.MEADOW || t === T.RIVER)) growth += 1;
        if (k === IMP.FISHING && g.resource[i] === RES.FISH) growth += 1;
        if (k === IMP.MINE && (g.resource[i] === RES.MARBLE || g.resource[i] === RES.GEMS || (g.resource[i] === RES.IRON && p.techs.includes('iron')))) coin += 2;
        const v = (growth * need + coin * 1.25) * P.build;
        opts.push({ v: v / def.cost, cost: def.cost, run: () => g.improve(i % g.W, (i / g.W) | 0, k) });
      }
    }
  }
  // Techs.
  const counts = {};
  for (const k of p.techs) counts[TECH[k].age] = (counts[TECH[k].age] || 0) + 1;
  for (const t of TECHS) {
    if (!g.canResearch(p.id, t.key)) continue;
    const cost = g.techCost(p.id, t.key);
    let v = 2.2;
    const have = counts[t.age] || 0;
    const need = techsNeeded(p.age);
    if (t.age === p.age && have === need - 1) v += 3.5; // the last one needed brings a new age
    if (t.age === p.age && have < need - 1) v += 1.2;
    v += techUse(g, p, t.key, atWar);
    opts.push({ v: v / cost, cost, run: () => g.research(t.key) });
  }
  // Buildings.
  for (const c of cities) {
    for (const [key, b] of Object.entries(BUILDINGS)) {
      if (c.buildings.includes(key)) continue;
      if (b.tech && !p.techs.includes(b.tech)) continue;
      if (b.coastal && g.coastTile(c) < 0) continue;
      let v = (b.coin || 0) * 1.25 + (b.growth || 0) * 1.1 + (b.score || 0) * 0.01 + (b.research || 0) * 12;
      if (key === 'walls') v = threatAt(g, p.id, c.x, c.y, 5) > 0 || atWar ? 4 : c.capital ? 0.8 : 0.3;
      if (key === 'barracks') v = atWar ? 1.5 : 0.3;
      if (key === 'harbor') v = 1 + countImp(g, c, IMP.FISHING);
      if (key === 'windmill') v = countImp(g, c, IMP.FARM) * 1.1;
      opts.push({ v: (v * P.build) / b.cost, cost: b.cost, run: () => g.buyBuilding(c.id, key) });
    }
  }
  // Wonders, when rich.
  if (p.coins > 30) {
    const cap = g.city(p.capital) || cities[0];
    for (const [key, w] of Object.entries(WONDERS)) {
      if (g.wonders[key] || (w.tech && !p.techs.includes(w.tech))) continue;
      opts.push({ v: (w.score / 60) / w.cost, cost: w.cost, run: () => g.buyWonder(cap.id, key) });
    }
  }
  opts.sort((a, b) => b.v - a.v);
  for (const o of opts) {
    if (o.cost > p.coins - reserve) continue;
    // Poor value is still worth buying when coins are piling up.
    if (o.v < (p.coins > o.cost * 2 ? 0.0005 : 0.1)) continue;
    try {
      return o.run();
    } catch {
      // A choice that turned out impossible; try the next.
    }
  }
  return null;
}

/** How badly a people at war lacks siege engines (0 to 4). */
function siegeShortage(g, p) {
  const have = g.unitsOf(p.id).filter((u) => u.cls === 'siege').length;
  return Math.max(0, Math.min(4, 2 + g.citiesOf(p.id).length / 3 - have));
}

function countPending(g, c) {
  let n = 0;
  for (const i of g.tilesOf(c)) if (g.pending[i]) n++;
  return n;
}

function countImp(g, c, k) {
  let n = 0;
  for (const i of g.tilesOf(c)) if (g.imp[i] === k || g.pending[i] === k) n++;
  return n;
}

function techUse(g, p, key, atWar) {
  const cities = g.citiesOf(p.id);
  let forest = 0;
  let hills = 0;
  let water = 0;
  for (const c of cities) {
    for (const i of g.tilesOf(c)) {
      const t = g.terrain[i];
      if (t === T.FOREST || t === T.TAIGA) forest++;
      else if (t === T.HILLS || t === T.MOUNTAIN) hills++;
      else if (t === T.COAST || t === T.LAKE) water++;
    }
  }
  switch (key) {
    case 'woodcraft': return forest * 0.35;
    case 'masonry': return hills * 0.35 + (atWar ? 1 : 0.3);
    case 'sailing': return water * 0.25 + (islandOnly(g, p) ? 3 : 0);
    case 'archery': return atWar ? 2 : 0.8;
    case 'riding': return atWar ? 1.6 : 0.9;
    case 'mathematics': return atWar ? 2 : 0.5;
    case 'currency': case 'guilds': case 'banking': case 'radio': return 1.5;
    case 'wheel': return cities.length > 2 ? 1 : 0.2;
    case 'law': return 1.2;
    case 'plough': case 'fertilizer': case 'sanitation': return cities.length * 0.4;
    case 'navigation': case 'exploration': return islandOnly(g, p) ? 2 : 0.2;
    default: return 0.6;
  }
}

function islandOnly(g, p) {
  const cap = g.city(p.capital);
  if (!cap) return false;
  return g.map.partSize[g.map.part[cap.y * g.W + cap.x]] < 120;
}

// ---------------------------------------------------------------------------
// Units

/** Travel distance (in moves) from every tile to the goal tile. */
function field(g, memo, goal, naval, sail) {
  const key = `${goal}:${naval ? 1 : 0}:${sail ? 1 : 0}`;
  let f = memo.fields.get(key);
  if (f) return f;
  const { W, H, terrain } = g;
  f = new Float32Array(W * H).fill(Infinity);
  f[goal] = 0;
  const heap = new MinHeap();
  heap.push(goal, 0);
  while (heap.size) {
    const c = heap.pop();
    const d = f[c];
    const cx = c % W;
    const cy = (c / W) | 0;
    for (const [dx, dy] of D8) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      const t = terrain[ni];
      const water = isWater(t) && !g.cityAt(ni);
      let cost;
      if (naval) cost = water || g.cityAt(ni) ? 1 : Infinity;
      else if (water) cost = sail ? 1.5 : Infinity;
      else cost = TERRAIN[t].move;
      if (cost === Infinity) continue;
      const nd = d + cost;
      if (nd < f[ni]) {
        f[ni] = nd;
        heap.push(ni, nd);
      }
    }
  }
  memo.fields.set(key, f);
  return f;
}

function act(g, p, u, memo) {
  const c = UNIT_CLASSES[u.cls];
  if (c.settler) return settle(g, p, u, memo);
  // 1. The best strike now or after moving.
  const strike = bestStrike(g, p, u);
  if (strike && strike.v > 0.5) {
    const ev = [];
    if (strike.moveTo >= 0) ev.push(...g.move(u.id, strike.moveTo % g.W, (strike.moveTo / g.W) | 0));
    ev.push(...g.attack(u.id, strike.target.x, strike.target.y));
    return ev;
  }
  if (u.mp <= 0) return null;
  const reach = reachable(g, u);
  // Outdated soldiers go home to be refitted (or are let go when it would not pay).
  const gap = p.age - u.age;
  const hereCity = g.cityAt(u.y * g.W + u.x);
  if (gap >= 2 && !c.naval) {
    if (hereCity && hereCity.owner === p.id) {
      try {
        return g.upgrade(u.id);
      } catch {
        if (gap >= 3 && g.upkeepOf(p.id) > 0) return g.disband(u.id);
      }
    } else if (!threatAt(g, p.id, u.x, u.y, 3)) {
      let home = null;
      let hd = Infinity;
      for (const city of g.citiesOf(p.id)) {
        const d = dist(city, u);
        if (d < hd && !g.unitAt(city.x, city.y)) {
          hd = d;
          home = city;
        }
      }
      if (home) {
        const hi = home.y * g.W + home.x;
        if (reach.has(hi) && reach.get(hi).end) return g.move(u.id, home.x, home.y);
        const f = field(g, memo, hi, false, p.techs.includes('sailing'));
        let best = -1;
        let bs = f[u.y * g.W + u.x];
        for (const [i, r] of reach) {
          if (r.end && f[i] < bs) {
            bs = f[i];
            best = i;
          }
        }
        if (best >= 0) return g.move(u.id, best % g.W, (best / g.W) | 0);
      }
    }
  }
  // 2. Take an empty city or village we can reach.
  let take = null;
  for (const [i, r] of reach) {
    if (!r.end) continue;
    const city = g.cityAt(i);
    if (city && city.owner !== p.id && g.atWar(p.id, city.owner) && !c.naval) {
      const d = r.cost;
      if (!take || d < take.d) take = { i, d };
    }
  }
  if (take) return g.move(u.id, take.i % g.W, (take.i / g.W) | 0);
  // 3. Defend a threatened city of ours that stands empty.
  const here = g.cityAt(u.y * g.W + u.x);
  if (here && here.owner === p.id && threatAt(g, p.id, here.x, here.y, 3) > 0) return fortify(u);
  for (const city of g.citiesOf(p.id)) {
    if (g.unitAt(city.x, city.y)) continue;
    if (threatAt(g, p.id, city.x, city.y, 3) <= 0) continue;
    const i = city.y * g.W + city.x;
    if (reach.has(i) && reach.get(i).end) return g.move(u.id, city.x, city.y);
  }
  // 4. March on a goal.
  const goal = pickGoal(g, p, u, memo);
  if (goal >= 0) {
    const f = field(g, memo, goal, c.naval, p.techs.includes('sailing'));
    let best = -1;
    let bs = f[u.y * g.W + u.x];
    for (const [i, r] of reach) {
      if (!r.end) continue;
      const v = f[i] + danger(g, p, u, i) * 0.6 - TERRAIN[g.terrain[i]].def * 0.05;
      if (v < bs - 0.01) {
        bs = v;
        best = i;
      }
    }
    if (best >= 0) {
      memo.claimed.add(goal);
      return g.move(u.id, best % g.W, (best / g.W) | 0);
    }
  }
  // 5. Pillage enemy fields, upgrade at home, or rest.
  const i = u.y * g.W + u.x;
  if (!u.acted && g.imp[i] && g.owner[i] && g.atWar(p.id, g.owner[i])) return g.pillage(u.id);
  if (here && here.owner === p.id && u.age < p.age && p.coins > 12) {
    try {
      return g.upgrade(u.id);
    } catch {
      return fortify(u);
    }
  }
  return fortify(u);
}

function fortify(u) {
  u.mp = 0;
  return null;
}

function danger(g, p, u, i) {
  const x = i % g.W;
  const y = (i / g.W) | 0;
  let d = 0;
  for (const e of g.units) {
    if (e.owner === p.id || !g.atWar(p.id, e.owner)) continue;
    const ce = UNIT_CLASSES[e.cls];
    if (ce.settler) continue;
    const r = Math.max(Math.abs(e.x - x), Math.abs(e.y - y));
    if (r <= ce.range + ce.move) d += (ce.atk * tierMult(e.age)) / (UNIT_CLASSES[u.cls].def * tierMult(u.age) + 0.5);
  }
  return d;
}

/** Where this unit should head: an enemy city, a village, or home. */
function pickGoal(g, p, u, memo) {
  const c = UNIT_CLASSES[u.cls];
  const cands = [];
  for (const city of g.cities) {
    if (!city.alive || city.owner === p.id) continue;
    const war = g.atWar(p.id, city.owner);
    if (!war) continue;
    const d = dist(city, u);
    const i = city.y * g.W + city.x;
    let s = d;
    if (city.village) s -= 3;
    if (memo.claimed.has(i) && city.village) s += 6;
    if (!city.village) s += (g.unitAt(city.x, city.y) ? 3 : 0) + (city.buildings.includes('walls') ? 3 : 0) - (city.capital ? 1 : 0);
    if (c.naval) s += 4;
    cands.push({ i, s });
  }
  cands.sort((a, b) => a.s - b.s);
  for (const cand of cands.slice(0, 4)) {
    const f = field(g, memo, cand.i, c.naval, p.techs.includes('sailing'));
    if (f[u.y * g.W + u.x] < Infinity) return cand.i;
  }
  // Nothing to march on: stand in an empty city of ours.
  for (const city of g.citiesOf(p.id)) {
    if (!g.unitAt(city.x, city.y)) return city.y * g.W + city.x;
  }
  return -1;
}

function bestStrike(g, p, u) {
  const c = UNIT_CLASSES[u.cls];
  if (c.settler || u.acted || (u.embarked && !c.naval)) return null;
  let best = null;
  const consider = (target, moveTo) => {
    const sim = moveTo >= 0 ? { ...u, x: moveTo % g.W, y: (moveTo / g.W) | 0, rested: false } : u;
    if (!canAttack(g, sim, target)) return;
    const r = preview(g, sim, target);
    const tv = UNIT_CLASSES[target.cls].cost * tierMult(target.age);
    let v = (r.dmg / target.maxHp) * tv * 1.2 + (r.kills ? tv * 1.6 : 0);
    const inCity = g.cityAt(target.y * g.W + target.x);
    // Breaking a city's garrison is what wins wars.
    if (inCity) v += r.kills ? 8 : 2.5 * (r.dmg / target.maxHp) * 4;
    v -= (r.ret / u.maxHp) * c.cost * tierMult(u.age) * (r.dies ? 3 : 1.1);
    if (moveTo >= 0) v -= danger(g, p, u, moveTo) * (inCity ? 0.15 : 0.4);
    if (!best || v > best.v) best = { v, target, moveTo };
  };
  const enemies = g.units.filter((e) => e.owner !== p.id && g.atWar(p.id, e.owner) && dist(e, u) <= c.range + unitReach(u) + 1);
  if (!enemies.length) return null;
  for (const e of enemies) consider(e, -1);
  if (u.mp > 0) {
    const reach = reachable(g, u);
    for (const [i, r] of reach) {
      if (!r.end) continue;
      const x = i % g.W;
      const y = (i / g.W) | 0;
      if (isWater(g.terrain[i]) && !c.naval && !g.cityAt(i)) continue;
      for (const e of enemies) if (Math.max(Math.abs(e.x - x), Math.abs(e.y - y)) <= c.range) consider(e, i);
    }
  }
  return best;
}

function unitReach(u) {
  return Math.ceil(u.mp);
}

// ---------------------------------------------------------------------------
// Settlers

function bestSite(g, pid, from) {
  const { W, H } = g;
  let best = -1;
  let bs = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!canHoldCity(g.terrain[i])) continue;
      if (g.owner[i] && g.owner[i] !== pid) continue;
      const d = Math.max(Math.abs(x - from.x), Math.abs(y - from.y));
      if (d > 9) continue;
      if (g.map.part[i] !== g.map.part[from.y * W + from.x]) continue;
      let ok = true;
      for (const c of g.cities) {
        if (c.alive && Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) < CITY_SPACING + 1) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const s = g.map.site[i] - d * 0.8 - (g.owner[i] === pid ? 0 : 1);
      if (s > bs) {
        bs = s;
        best = i;
      }
    }
  }
  return bs > 8 ? best : -1;
}

function settle(g, p, u, memo) {
  const W = g.W;
  const here = u.y * W + u.x;
  const valid = (i) => {
    if (i < 0) return false;
    const x = i % W;
    const y = (i / W) | 0;
    if (g.owner[i] && g.owner[i] !== p.id) return false;
    return !g.cities.some((c) => c.alive && Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) < CITY_SPACING);
  };
  if (u.goal === undefined || !valid(u.goal)) u.goal = bestSite(g, p.id, u);
  // Nowhere left to settle: they go back to their fields.
  if (u.goal < 0) return !g.canFound(u) ? g.found(u.id) : g.disband(u.id);
  if (here === u.goal && !g.canFound(u)) return g.found(u.id);
  if (u.mp <= 0) return null;
  const f = field(g, memo, u.goal, false, false);
  const reach = reachable(g, u);
  let best = -1;
  let bs = f[here];
  for (const [i, r] of reach) {
    if (!r.end || isWater(g.terrain[i])) continue;
    const v = f[i] + danger(g, p, u, i);
    if (v < bs) {
      bs = v;
      best = i;
    }
  }
  if (best < 0) return !g.canFound(u) ? g.found(u.id) : null;
  return g.move(u.id, best % W, (best / W) | 0);
}
