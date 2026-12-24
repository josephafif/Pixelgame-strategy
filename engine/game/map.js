// The playing field: a generated world turned into game terrain, special
// resources, start positions for every people and neutral villages to
// claim. The world itself (heights, biomes, trees) is kept for drawing.

import { generateWorld } from '../world/worldgen.js';
import { B, D } from '../world/biomes.js';
import { Rng } from '../core/rng.js';
import { T, RES, MAP_SIZES, TERRAIN, isWater } from './defs.js';

const BIOME_TO_T = [];
BIOME_TO_T[B.DEEP] = T.OCEAN;
BIOME_TO_T[B.SEA] = T.COAST;
BIOME_TO_T[B.LAKE] = T.LAKE;
BIOME_TO_T[B.RIVER] = T.RIVER;
BIOME_TO_T[B.BEACH] = T.BEACH;
BIOME_TO_T[B.GRASS] = T.PLAINS;
BIOME_TO_T[B.MEADOW] = T.MEADOW;
BIOME_TO_T[B.FOREST] = T.FOREST;
BIOME_TO_T[B.TAIGA] = T.TAIGA;
BIOME_TO_T[B.MARSH] = T.MARSH;
BIOME_TO_T[B.DESERT] = T.DESERT;
BIOME_TO_T[B.HILLS] = T.HILLS;
BIOME_TO_T[B.MOUNTAIN] = T.MOUNTAIN;
BIOME_TO_T[B.PEAK] = T.PEAK;
BIOME_TO_T[B.SNOW] = T.TUNDRA;
BIOME_TO_T[B.ASH] = T.ASH;

const DEP_TO_RES = [];
DEP_TO_RES[D.IRON] = RES.IRON;
DEP_TO_RES[D.COAL] = RES.COAL;
DEP_TO_RES[D.CRYSTAL] = RES.GEMS;
DEP_TO_RES[D.HERBS] = RES.HERBS;
DEP_TO_RES[D.FISH] = RES.FISH;
DEP_TO_RES[D.STONE] = RES.MARBLE;

export const D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** What a tile could give a city: farmland, timber, stone, fish. */
function tileValue(terrain, resource, i) {
  const t = terrain[i];
  let v = 0;
  if (t === T.MEADOW) v = 3;
  else if (t === T.PLAINS || t === T.RIVER) v = 2.4;
  else if (t === T.FOREST || t === T.TAIGA) v = 1.6;
  else if (t === T.HILLS) v = 1.4;
  else if (t === T.COAST || t === T.LAKE) v = 1.2;
  else if (t === T.BEACH || t === T.ASH) v = 1;
  else if (t === T.DESERT || t === T.TUNDRA || t === T.MARSH) v = 0.5;
  else if (t === T.MOUNTAIN) v = 0.7;
  if (resource[i]) v += 1.5;
  return v;
}

export function canHoldCity(t) {
  return !isWater(t) && t !== T.PEAK && t !== T.MOUNTAIN && t !== T.RIVER;
}

/**
 * Generate the map. players: how many peoples start. Returns { world, W,
 * H, terrain, resource, part, starts: [{x, y}], villages: [{x, y}] }.
 */
export function makeMap({ seed = 1, size = 'medium', players = 4, landFraction = 0.46 } = {}) {
  const dims = MAP_SIZES[size] || MAP_SIZES.medium;
  const world = generateWorld({ seed, width: dims.w, height: dims.h, landFraction });
  const W = world.width;
  const H = world.height;
  const N = W * H;
  const terrain = new Uint8Array(N);
  const resource = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    terrain[i] = BIOME_TO_T[world.biome[i]];
    const d = world.deposit[i];
    if (d) resource[i] = DEP_TO_RES[d] || 0;
  }
  // Fish only in water, ores only on land.
  for (let i = 0; i < N; i++) {
    const r = resource[i];
    if (r === RES.FISH && !isWater(terrain[i])) resource[i] = 0;
    if (r && r !== RES.FISH && isWater(terrain[i])) resource[i] = 0;
  }
  // Landmasses (walkable land).
  const part = new Int32Array(N).fill(-1);
  const partSize = [];
  const stack = [];
  for (let i = 0; i < N; i++) {
    if (part[i] >= 0 || isWater(terrain[i]) || terrain[i] === T.PEAK) continue;
    const id = partSize.length;
    let n = 0;
    part[i] = id;
    stack.push(i);
    while (stack.length) {
      const c = stack.pop();
      n++;
      const x = c % W;
      const y = (c / W) | 0;
      for (const [dx, dy] of D8) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (part[ni] >= 0 || isWater(terrain[ni]) || terrain[ni] === T.PEAK) continue;
        part[ni] = id;
        stack.push(ni);
      }
    }
    partSize.push(n);
  }
  // How good each tile is for a city: what lies within two tiles.
  const site = new Float32Array(N);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!canHoldCity(terrain[i]) || partSize[part[i]] < 10) continue;
      let s = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const w = Math.max(Math.abs(dx), Math.abs(dy)) <= 1 ? 1 : 0.6;
          s += tileValue(terrain, resource, yy * W + xx) * w;
        }
      }
      // A river or the sea at the gate.
      for (const [dx, dy] of D8) {
        const t = terrain[(y + dy) * W + x + dx];
        if (t === T.RIVER || t === T.COAST || t === T.LAKE) {
          s += 2;
          break;
        }
      }
      site[i] = s;
    }
  }
  const rng = new Rng(seed ^ 0x2fa1b);
  const cands = [];
  for (let i = 0; i < N; i++) if (site[i] > 0) cands.push(i);
  cands.sort((a, b) => site[b] - site[a]);
  // Start positions: good land, as far apart as possible, on the large landmasses.
  const big = partSize.map((n, k) => [k, n]).sort((a, b) => b[1] - a[1]);
  const okPart = new Set(big.filter(([, n]) => n >= Math.max(40, (N * 0.04))).map(([k]) => k));
  if (!okPart.size) okPart.add(big[0][0]);
  const good = cands.filter((i) => okPart.has(part[i])).slice(0, Math.max(40, Math.floor(cands.length * 0.35)));
  const starts = [];
  const dist = (a, b) => Math.max(Math.abs((a % W) - (b % W)), Math.abs(((a / W) | 0) - ((b / W) | 0)));
  for (let k = 0; k < players; k++) {
    let best = -1;
    let bestS = -Infinity;
    for (const i of good) {
      const x = i % W;
      const y = (i / W) | 0;
      if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue;
      let dmin = starts.length ? Infinity : Math.min(W, H) / 2;
      for (const s of starts) dmin = Math.min(dmin, dist(i, s));
      if (dmin < 5) continue;
      const s = site[i] * 0.35 + Math.min(dmin, 30) * 1.6 + rng.next();
      if (s > bestS) {
        bestS = s;
        best = i;
      }
    }
    if (best < 0) best = good.find((i) => !starts.includes(i)) ?? cands[k];
    starts.push(best);
  }
  // Neutral villages: on fair land, apart from each other and from capitals.
  let land = 0;
  for (let i = 0; i < N; i++) if (!isWater(terrain[i])) land++;
  const want = Math.max(players * 2, Math.round(land / 55));
  const villages = [];
  const taken = [...starts];
  const pool = cands.filter((i) => partSize[part[i]] >= 6);
  // First, two near every start (a fair beginning)...
  for (const s of starts) {
    let got = 0;
    for (const i of pool) {
      if (got >= 2) break;
      const d = dist(i, s);
      if (d < 3 || d > 7) continue;
      if (taken.some((t) => dist(t, i) < 3)) continue;
      villages.push(i);
      taken.push(i);
      got++;
    }
  }
  // ...then across the world.
  const shuffled = rng.shuffle(pool.slice(0, Math.floor(pool.length * 0.7)));
  for (const i of shuffled) {
    if (villages.length >= want) break;
    if (taken.some((t) => dist(t, i) < (starts.includes(t) ? 4 : 3))) continue;
    villages.push(i);
    taken.push(i);
  }
  const xy = (i) => ({ x: i % W, y: (i / W) | 0 });
  return { world, W, H, terrain, resource, part, partSize, site, starts: starts.map(xy), villages: villages.map(xy) };
}

export function moveCost(t) {
  return TERRAIN[t].move;
}
