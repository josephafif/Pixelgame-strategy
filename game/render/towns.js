// What the land looks like as peoples work it: towns laid out tile by tile
// (a square or palace at the heart, rows of houses along streets, temples,
// markets and the rest standing where they were built, walls round it),
// fields on farms, lumber camps and mines, roads between cities. Pure
// decoration of the game state, drawn on the half-tile cell grid that the
// chunk painter reads.

import { C, RD, CROP_KEYS, CHUNK_CELLS } from '../../engine/civ/town.js';
import { B } from '../../engine/world/biomes.js';
import { T, IMP, isWater } from '../../engine/game/defs.js';
import { D8 } from '../../engine/game/map.js';

const CROPS_BY_CLIMATE = [
  ['wheat', 'wheat', 'barley', 'cabbage', 'turnip'],
  ['millet', 'wheat', 'millet', 'barley'],
  ['barley', 'turnip', 'barley', 'cabbage'],
  ['rice', 'corn', 'rice', 'millet'],
  ['rice', 'rice', 'corn'],
];

/** Where each city building stands and how large it is (cells). */
export const LANDMARK = {
  temple: ['temple', 2, 2],
  granary: ['granary', 2, 1],
  barracks: ['barracks', 2, 1],
  library: ['university', 2, 2],
  harbor: ['harbor', 2, 1],
  market: ['market', 2, 2],
  arena: ['amphitheater', 2, 2],
  workshop: ['workshop', 2, 2],
  windmill: ['windmill', 1, 1],
  university: ['university', 2, 2],
  bank: ['bank', 2, 2],
  factory: ['factory', 2, 2],
  station: ['station', 2, 2],
  exchange: ['office', 1, 1],
};

export const WONDER_ART = {
  stones: ['temple', 2, 2, 0],
  ziggurat: ['temple', 2, 2, 1],
  colossus: ['monument', 2, 2, 3],
  library: ['university', 2, 2, 3],
  cathedral: ['temple', 2, 2, 4],
  palace: ['palace', 2, 2, 5],
  exhibition: ['station', 2, 2, 6],
  tower: ['office', 2, 2, 7],
};

function hash(a, b, c = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Climate (building style) of a tile, as the art knows it. */
export function climateOf(world, i) {
  const b = world.biome[i];
  const t = world.temp[i];
  const m = world.moist[i];
  if (b === B.MARSH) return 4;
  if (b === B.DESERT || (b === B.ASH && t > 0.5) || (t > 0.6 && m < 0.42 && b !== B.FOREST)) return 1;
  if (b === B.SNOW || b === B.TAIGA || t < 0.3) return 2;
  if (t > 0.68 && m > 0.55) return 3;
  return 0;
}

export class Towns {
  constructor(game) {
    this.g = game;
    const { W, H } = game;
    this.W = W;
    this.H = H;
    this.CW = W * 2;
    this.CH = H * 2;
    const n = this.CW * this.CH;
    this.cell = new Uint8Array(n);
    this.aux = new Uint8Array(n);
    this.bld = new Int32Array(n).fill(-1);
    this.cleared = new Uint8Array(W * H);
    this.blds = [];
    this.free = [];
    this.chunksX = Math.ceil(this.CW / CHUNK_CELLS);
    this.chunksY = Math.ceil(this.CH / CHUNK_CELLS);
    this.dirty = new Set();
    this.lay = new Map();
    this.lastImp = new Uint8Array(W * H);
    this.lastRoad = new Uint8Array(W * H);
    this.lastOwner = new Uint8Array(W * H);
    this.urbanOf = new Int32Array(W * H).fill(0); // city id whose town covers a tile
    this.climate = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) this.climate[i] = climateOf(game.world, i);
    game.world.climate = this.climate; // the chunk painter reads it too
    this.ver = 0;
  }

  setGame(g) {
    this.g = g;
  }

  touchTile(i) {
    const x = (i % this.W) * 2;
    const y = ((i / this.W) | 0) * 2;
    // Sprites stand up to a tile above their footprint and cast shadows right.
    for (const [cx, cy] of [[x, y], [x + 1, y + 1], [x, y - 4], [x + 3, y + 1], [x - 2, y]]) {
      if (cx < 0 || cy < 0 || cx >= this.CW || cy >= this.CH) continue;
      this.dirty.add(((cy / CHUNK_CELLS) | 0) * this.chunksX + ((cx / CHUNK_CELLS) | 0));
    }
    this.ver++;
  }

  // -------------------------------------------------------------------------
  // Keeping up with the game

  /** Bring the picture up to date with the game; returns true if anything changed. */
  sync() {
    const g = this.g;
    const before = this.ver;
    const changed = new Set();
    // Cities first: they decide which tiles are town.
    for (const c of g.cities) {
      const owner = c.owner ? g.player(c.owner) : null;
      const sig = `${c.alive}|${c.owner}|${c.size}|${c.capital}|${c.buildings.join(',')}|${c.wonders.join(',')}|${owner ? owner.age : 0}|${c.village}`;
      const L = this.lay.get(c.id);
      if (L && L.sig === sig) continue;
      for (const i of this.replan(c, L, sig)) changed.add(i);
    }
    // Then the land: improvements, roads, owners (roads take their owner's craft).
    const N = this.W * this.H;
    for (let i = 0; i < N; i++) {
      const imp = g.imp[i];
      const road = g.road[i] ? 1 + (g.owner[i] || 0) : 0;
      if (imp !== this.lastImp[i] || road !== this.lastRoad[i] || (road && g.owner[i] !== this.lastOwner[i])) {
        this.lastImp[i] = imp;
        this.lastRoad[i] = road;
        this.lastOwner[i] = g.owner[i];
        changed.add(i);
        // Roads join towards their neighbours: those tiles redraw too.
        if (road) for (const [dx, dy] of D8) {
          const x = (i % this.W) + dx;
          const y = ((i / this.W) | 0) + dy;
          if (x >= 0 && y >= 0 && x < this.W && y < this.H) changed.add(y * this.W + x);
        }
      }
    }
    for (const i of changed) this.paintTile(i);
    return this.ver !== before;
  }

  /** A new turn: old houses are rebuilt little by little in the newer style. */
  turn() {
    const g = this.g;
    for (const c of g.cities) {
      const L = this.lay.get(c.id);
      if (!L || !c.alive || !c.owner) continue;
      const age = g.player(c.owner).age;
      let n = 0;
      for (const [i, a] of L.tileAge) {
        if (a < age && hash(i, g.turn, c.id) % 4 === 0) {
          L.tileAge.set(i, a + 1 + (age - a > 2 ? 1 : 0));
          n++;
        }
      }
      if (n) {
        L.sig = '';
      }
    }
    this.sync();
  }

  // -------------------------------------------------------------------------
  // Towns

  /** Choose the city's town tiles and give each a role; returns tiles to repaint. */
  replan(c, L, sig) {
    const g = this.g;
    const W = this.W;
    const touched = new Set();
    if (!L) {
      L = { id: c.id, tiles: [], roles: new Map(), tileAge: new Map(), sig: '', built: new Map(), captured: -1, owner: c.owner };
      this.lay.set(c.id, L);
    }
    if (L.owner !== c.owner) {
      L.captured = g.turn;
      L.owner = c.owner;
    }
    for (const i of L.tiles) {
      touched.add(i);
      if (this.urbanOf[i] === c.id) this.urbanOf[i] = 0;
    }
    L.sig = sig;
    if (!c.alive) {
      L.tiles = [];
      return touched;
    }
    const ci = c.y * W + c.x;
    const age = c.owner ? g.player(c.owner).age : 0;
    // Landmarks this city has, in the order they were built.
    const marks = [];
    for (const b of c.buildings) {
      if (b === 'walls' || !LANDMARK[b]) continue;
      marks.push({ key: b, art: LANDMARK[b] });
      if (!L.built.has(b)) L.built.set(b, g.turn);
    }
    for (const w of c.wonders) {
      marks.push({ key: `w:${w}`, art: WONDER_ART[w], wonder: true });
      if (!L.built.has(`w:${w}`)) L.built.set(`w:${w}`, g.turn);
    }
    const big = marks.filter((m) => m.art[2] === 2 && m.art[1] === 2).length;
    // Room for its people and its great buildings, but the land round the
    // town stays open: a town never sprawls past ten tiles.
    const homes = Math.ceil(c.size * 0.45);
    const want = c.village ? 1 : Math.min(10, 1 + homes + Math.min(big, 6));
    // Town tiles: the city's own, then the nearest free land round it.
    const tiles = [ci];
    const cand = [];
    for (let r = 1; r <= 3; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = c.x + dx;
          const y = c.y + dy;
          if (x < 0 || y < 0 || x >= W || y >= this.H) continue;
          const i = y * W + x;
          const t = g.terrain[i];
          if (isWater(t) || t === T.PEAK || t === T.MOUNTAIN || t === T.RIVER) continue;
          if (g.imp[i] || g.pending[i] || g.cityAt(i)) continue;
          if (g.claim[i] !== c.id) continue;
          if (this.urbanOf[i] && this.urbanOf[i] !== c.id) continue;
          // Keep the town in one piece, and towards flat ground.
          const flat = t === T.HILLS || t === T.FOREST || t === T.TAIGA || t === T.MARSH ? 0.6 : 0;
          cand.push({ i, s: r + flat + (Math.abs(dx) + Math.abs(dy)) * 0.15 + (hash(i, c.id) % 100) / 400 });
        }
      }
    }
    cand.sort((a, b) => a.s - b.s);
    for (const k of cand) {
      if (tiles.length >= want) break;
      const x = k.i % W;
      const y = (k.i / W) | 0;
      if (!tiles.some((t) => Math.max(Math.abs((t % W) - x), Math.abs(((t / W) | 0) - y)) === 1)) continue;
      tiles.push(k.i);
    }
    L.tiles = tiles;
    for (const i of tiles) {
      this.urbanOf[i] = c.id;
      touched.add(i);
    }
    // Roles: the heart, then landmarks nearest it, then houses.
    L.roles = new Map();
    L.roles.set(ci, { kind: 'heart' });
    const rest = tiles.slice(1);
    const halves = marks.filter((m) => !(m.art[1] === 2 && m.art[2] === 2));
    // Wonders first, then the newest buildings; at least a third stays homes.
    const great = marks.filter((m) => m.art[1] === 2 && m.art[2] === 2).sort((a, b) => (b.wonder ? 1 : 0) - (a.wonder ? 1 : 0) || marks.indexOf(b) - marks.indexOf(a));
    const room = Math.max(great.some((m) => m.wonder) ? 1 : 0, Math.ceil(rest.length * 0.66));
    let k = 0;
    for (const m of great) {
      if (k >= rest.length || k >= room) break;
      L.roles.set(rest[k++], { kind: 'landmark', mark: m });
    }
    for (; k < rest.length; k++) {
      const role = { kind: 'houses' };
      if (halves.length) role.half = halves.shift();
      L.roles.set(rest[k], role);
      if (!L.tileAge.has(rest[k])) L.tileAge.set(rest[k], age);
    }
    // Small landmarks that found no room squeeze into the heart's corner.
    L.overflow = halves;
    if (!L.tileAge.has(ci)) L.tileAge.set(ci, age);
    // Walls ring the town, until the age of steam pulls them down.
    L.walls = c.buildings.includes('walls') && age < 6;
    const ring = new Set();
    if (L.walls) {
      const set = new Set(tiles);
      for (const i of tiles) {
        const x = i % W;
        const y = (i / W) | 0;
        for (const [dx, dy] of D8) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= this.H) continue;
          const j = yy * W + xx;
          const t = g.terrain[j];
          if (!set.has(j) && !isWater(t) && t !== T.RIVER && t !== T.PEAK) ring.add(j);
        }
      }
    }
    for (const i of L.ring || []) touched.add(i);
    L.ring = [...ring];
    for (const i of L.ring) touched.add(i);
    return touched;
  }

  // -------------------------------------------------------------------------
  // Painting tiles into cells

  clearTile(i) {
    const x0 = (i % this.W) * 2;
    const y0 = ((i / this.W) | 0) * 2;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const ci = (y0 + dy) * this.CW + x0 + dx;
        const id = this.bld[ci];
        if (id >= 0) this.removeBld(id);
        this.cell[ci] = C.FREE;
        this.aux[ci] = 0;
      }
    }
  }

  removeBld(id) {
    const b = this.blds[id];
    if (!b) return;
    for (let dy = 0; dy < b.d; dy++) {
      for (let dx = 0; dx < b.w; dx++) {
        const ci = (b.y + dy) * this.CW + b.x + dx;
        if (this.bld[ci] === id) {
          this.bld[ci] = -1;
          if (this.cell[ci] === C.BLD) this.cell[ci] = C.FREE;
        }
      }
    }
    this.blds[id] = null;
    this.free.push(id);
  }

  addBld(kind, x, y, w, d, era, civ, state = 0, v = null) {
    const id = this.free.length ? this.free.pop() : this.blds.length;
    const ti = (y >> 1) * this.W + (x >> 1);
    const b = { id, kind, x, y, w, d, era, cl: this.climate[ti], v: v ?? hash(x, y, era) % 64, state, civ };
    this.blds[id] = b;
    for (let dy = 0; dy < d; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const ci = (y + dy) * this.CW + x + dx;
        if (this.bld[ci] >= 0 && this.bld[ci] !== id) this.removeBld(this.bld[ci]);
        this.bld[ci] = id;
        this.cell[ci] = C.BLD;
        this.aux[ci] = 0;
      }
    }
    return b;
  }

  setCell(x, y, code, aux = 0) {
    const ci = y * this.CW + x;
    const id = this.bld[ci];
    if (id >= 0) this.removeBld(id);
    this.cell[ci] = code;
    this.aux[ci] = aux;
  }

  /** Redraw one tile from the game: town, walls, road, improvement or nothing. */
  paintTile(i) {
    const g = this.g;
    this.clearTile(i);
    const x0 = (i % this.W) * 2;
    const y0 = ((i / this.W) | 0) * 2;
    const tx = i % this.W;
    const ty = (i / this.W) | 0;
    let cleared = 0;
    const cid = this.urbanOf[i];
    const L = cid ? this.lay.get(cid) : null;
    const c = L ? g.city(cid) : null;
    if (L && c && c.alive) {
      this.paintTown(i, L, c, x0, y0);
      cleared = 1;
    } else {
      const imp = g.imp[i];
      const civ = g.owner[i];
      const era = civ ? g.player(civ).age : 0;
      if (imp === IMP.FARM) {
        const crops = CROPS_BY_CLIMATE[this.climate[i]];
        const h = hash(tx, ty, 7);
        const crop = CROP_KEYS.indexOf(crops[h % crops.length]) + 1;
        const tag = (h >>> 8) & 15;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) this.setCell(x0 + dx, y0 + dy, C.FIELD, (tag << 4) | crop | ((h >>> 4) & 1 ? 8 : 0));
        cleared = 1;
      } else if (imp === IMP.LUMBER) {
        this.addBld('lumbercamp', x0, y0, 2, 2, era, civ);
        cleared = 1;
      } else if (imp === IMP.MINE) {
        // The rocks stay; the mine sits at their foot.
        this.addBld('mine', x0, y0 + 1, 2, 1, era, civ);
        cleared = 1;
      }
    }
    // Walls round a town.
    for (const L2 of this.lay.values()) {
      if (!L2.walls || cid || !L2.ring.includes(i)) continue;
      const c2 = g.city(L2.id);
      if (!c2 || !c2.alive) continue;
      this.paintWall(i, L2, c2, x0, y0);
      cleared = 1;
    }
    // Roads over the rest.
    if (g.road[i] && !(L && c && c.alive)) {
      this.paintRoad(i, x0, y0);
      cleared = 1;
    }
    this.cleared[i] = cleared;
    this.touchTile(i);
  }

  paintRoad(i, x0, y0) {
    const g = this.g;
    const owner = g.owner[i];
    const p = owner ? g.player(owner) : null;
    const cls = p && p.techs.includes('railways') ? RD.RAIL : p && p.techs.includes('engineering') ? RD.PAVED : RD.PATH;
    const put = (x, y) => {
      const ci = y * this.CW + x;
      if (this.cell[ci] === C.BLD) return;
      this.setCell(x, y, C.ROAD, cls);
    };
    put(x0, y0);
    const tx = i % this.W;
    const ty = (i / this.W) | 0;
    // A cell towards each road (or town) neighbour, so the way is unbroken.
    const link = (dx, dy) => {
      const x = tx + dx;
      const y = ty + dy;
      if (x < 0 || y < 0 || x >= this.W || y >= this.H) return false;
      const j = y * this.W + x;
      return g.road[j] || this.urbanOf[j];
    };
    if (link(1, 0)) put(x0 + 1, y0);
    if (link(0, 1)) put(x0, y0 + 1);
    if (link(1, 1) && !link(1, 0) && !link(0, 1)) put(x0 + 1, y0 + 1);
  }

  paintWall(i, L, c, x0, y0) {
    const g = this.g;
    const age = g.player(c.owner).age;
    const set = new Set(L.tiles);
    const W = this.W;
    const tx = i % W;
    const ty = (i / W) | 0;
    // Which cells of this ring tile touch the town: walls run along them.
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const cx = x0 + dx;
        const cy = y0 + dy;
        let near = false;
        for (const [ex, ey] of D8) {
          const nx = (cx + ex) >> 1;
          const ny = (cy + ey) >> 1;
          if ((nx !== tx || ny !== ty) && set.has(ny * W + nx)) near = true;
        }
        if (!near) continue;
        const ci = cy * this.CW + cx;
        if (this.cell[ci] === C.BLD) continue;
        const road = g.road[i] && dx === 0 && dy === 0;
        this.addBld(road ? 'gate' : (cx + cy) % 5 === 0 ? 'tower' : 'wall', cx, cy, 1, 1, age, c.owner, 0, 0);
      }
    }
    // Link wall pieces to their wall neighbours.
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const ci = (y0 + dy) * this.CW + x0 + dx;
        const b = this.blds[this.bld[ci]];
        if (!b || (b.kind !== 'wall' && b.kind !== 'tower' && b.kind !== 'gate')) continue;
        b.v = this.wallLinks(x0 + dx, y0 + dy);
      }
    }
  }

  wallLinks(x, y) {
    const isWall = (cx, cy) => {
      if (cx < 0 || cy < 0 || cx >= this.CW || cy >= this.CH) return false;
      const b = this.blds[this.bld[cy * this.CW + cx]];
      return b && (b.kind === 'wall' || b.kind === 'tower' || b.kind === 'gate');
    };
    let m = 0;
    if (isWall(x, y - 1)) m |= 1;
    if (isWall(x + 1, y)) m |= 2;
    if (isWall(x, y + 1)) m |= 4;
    if (isWall(x - 1, y)) m |= 8;
    return m;
  }

  paintTown(i, L, c, x0, y0) {
    const g = this.g;
    const role = L.roles.get(i) || { kind: 'houses' };
    const owner = c.owner;
    const age = owner ? g.player(owner).age : 0;
    const tileAge = Math.min(age, L.tileAge.get(i) ?? age);
    const h = hash(i, c.id, 3);
    const ruined = L.captured >= 0 && g.turn <= L.captured + 1;
    const state = (k) => (ruined && k % 3 === 0 ? 1 : 0);
    const builtNow = (key) => L.built.get(key) === g.turn;
    if (role.kind === 'heart') {
      if (c.capital) {
        this.addBld('palace', x0, y0, 2, 2, age, owner, builtNow('palace') ? 2 : 0);
        return;
      }
      if (c.village) {
        this.addBld('hut', x0, y0, 1, 1, 0, 0);
        this.addBld('hut', x0 + 1, y0 + 1, 1, 1, 0, 0, 0, h % 64);
        this.setCell(x0 + 1, y0, C.YARD);
        this.setCell(x0, y0 + 1, C.YARD);
        return;
      }
      // A square with a well, and the small landmarks that found no room.
      this.setCell(x0, y0 + 1, C.PLAZA);
      this.setCell(x0 + 1, y0 + 1, C.PLAZA);
      const extra = L.overflow || [];
      if (extra.length) {
        const m = extra[0];
        if (m.art[1] === 1) {
          this.addBld(m.art[0], x0, y0, 1, 1, age, owner, builtNow(m.key) ? 2 : 0);
          this.addBld('well', x0 + 1, y0, 1, 1, age, owner);
        } else this.addBld(m.art[0], x0, y0, 2, 1, age, owner, builtNow(m.key) ? 2 : 0);
      } else {
        this.addBld('well', x0, y0, 1, 1, age, owner);
        this.setCell(x0 + 1, y0, C.PLAZA);
      }
      return;
    }
    if (role.kind === 'landmark') {
      const [kind, w, d, era] = role.mark.art;
      const e = era ?? age;
      this.addBld(kind, x0, y0, w, d, e, owner, builtNow(role.mark.key) ? 2 : 0);
      return;
    }
    // Houses along a street. Stone-age villages have huts and paths only.
    const streetCls = tileAge >= 3 ? RD.PAVED : tileAge >= 1 ? RD.STREET : RD.PATH;
    if (tileAge === 0) {
      const spots = [[0, 0], [1, 1], [1, 0], [0, 1]];
      const n = 2 + (h % 2);
      for (let k = 0; k < 4; k++) {
        const [dx, dy] = spots[(k + h) % 4];
        if (k < n) this.addBld('hut', x0 + dx, y0 + dy, 1, 1, 0, owner, state(k), (h >>> k) % 64);
        else this.setCell(x0 + dx, y0 + dy, C.YARD);
      }
      return;
    }
    // Top row: buildings facing the street below them.
    if (role.half) {
      const [kind, w, , era] = role.half.art;
      this.addBld(kind, x0, y0, w, 1, era ?? age, owner, builtNow(role.half.key) ? 2 : 0);
      if (w === 1) this.house(x0 + 1, y0, tileAge, owner, h, state(1));
    } else if (tileAge >= 6 && h % 3 === 0) {
      this.addBld('apartment', x0, y0, 2, 2, tileAge, owner, state(0), h % 64);
      return;
    } else if (tileAge >= 3 && h % 4 === 1) {
      this.addBld('rowhouse', x0, y0, 2, 1, tileAge, owner, state(0), h % 64);
    } else {
      this.house(x0, y0, tileAge, owner, h, state(0));
      this.house(x0 + 1, y0, tileAge, owner, h >>> 6, state(1));
    }
    // Bottom row: the street (or gardens where nothing leads).
    for (let dx = 0; dx < 2; dx++) this.setCell(x0 + dx, y0 + 1, C.ROAD, streetCls);
  }

  house(x, y, age, owner, h, state) {
    const kind = age >= 7 && h % 5 === 0 ? 'office' : age >= 1 && age <= 1 && h % 3 === 0 ? 'hut' : 'house';
    this.addBld(kind, x, y, 1, 1, age, owner, state, h % 64);
  }

  // -------------------------------------------------------------------------
  // For the painter

  chunkData(k) {
    const S = CHUNK_CELLS;
    const x0 = (k % this.chunksX) * S;
    const y0 = ((k / this.chunksX) | 0) * S;
    const cell = new Uint8Array(S * S);
    const aux = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) {
      const cy = y0 + y;
      if (cy >= this.CH) break;
      const w = Math.min(S, this.CW - x0);
      cell.set(this.cell.subarray(cy * this.CW + x0, cy * this.CW + x0 + w), y * S);
      aux.set(this.aux.subarray(cy * this.CW + x0, cy * this.CW + x0 + w), y * S);
    }
    const T2 = S / 2;
    const cleared = new Uint8Array(T2 * T2);
    for (let y = 0; y < T2; y++) {
      const ty = y0 / 2 + y;
      if (ty >= this.H) break;
      const w = Math.min(T2, this.W - x0 / 2);
      cleared.set(this.cleared.subarray(ty * this.W + x0 / 2, ty * this.W + x0 / 2 + w), y * T2);
    }
    const blds = [];
    for (const b of this.blds) {
      if (!b) continue;
      if (b.x >= x0 && b.x < x0 + S && b.y >= y0 && b.y < y0 + S) blds.push([b.id, b.kind, b.x, b.y, b.w, b.d, b.era, b.cl, b.v, b.state, b.civ]);
    }
    return { k, cell, aux, cleared, blds };
  }
}
