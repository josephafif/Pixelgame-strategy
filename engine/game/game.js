// Hearth & Banner: the game. Peoples take turns; on its turn a people's
// cities grow and pay coins, its units move, fight and take cities, and it
// spends coins on units, buildings, land improvements, wonders and techs.
// Everything a player does is a command that returns the events it caused
// (for the screen to animate). The game is deterministic: the same seed,
// options and commands always give the same game.

import { Rng } from '../core/rng.js';
import { makeMap, canHoldCity, D8 } from './map.js';
import {
  T, TERRAIN, isWater, AGES, TECHS, TECH, TECH_BASE, techsNeeded, UNIT_CLASSES, UNIT_NAMES, unitCost, upgradeCost,
  BUILDINGS, WONDERS, IMP, IMPROVEMENTS, RES, growthNeeded, borderRadius, rewardsFor, PEOPLES, DIFFICULTY,
  SCORE, VETERAN_KILLS, VETERAN_HP, freeUnits, workers, upkeep, CITY_SPACING,
} from './defs.js';
import { townName, nameRng, CULTURES } from './names.js';
import { reachable, routeTo, mpAfter, unitMoves } from './path.js';
import { canAttack, preview, dist } from './combat.js';

export const SAVE_VERSION = 1;

export class GameError extends Error {}

/** What a player may do on their turn, by name (saved, sent and replayed as [name, ...args]). */
export const COMMANDS = [
  'move', 'attack', 'pillage', 'found', 'disband', 'upgrade', 'buyUnit', 'buyBuilding', 'buyWonder', 'improve', 'research',
  'chooseReward', 'declareWar', 'offerPeace', 'answerPeace', 'endTurn',
];

function fail(msg) {
  throw new GameError(msg);
}

export class Game {
  /**
   * opts: { seed, size, turns (0: no limit), players: [{ people, name?,
   * ai, difficulty, color? }] }. Leave `restore` false; loadGame sets it.
   */
  constructor(opts = {}) {
    this.opts = {
      seed: 1,
      size: 'small',
      turns: 80,
      players: [{ people: 0, ai: false }, { people: 1, ai: true, difficulty: 'normal' }],
      ...opts,
    };
    this.seed = this.opts.seed;
    const map = makeMap({ seed: this.seed, size: this.opts.size, players: this.opts.players.length });
    this.map = map;
    this.world = map.world;
    this.W = map.W;
    this.H = map.H;
    this.terrain = map.terrain;
    this.resource = map.resource;
    const N = this.W * this.H;
    this.owner = new Uint8Array(N);
    this.claim = new Int16Array(N).fill(-1);
    this.imp = new Uint8Array(N);
    this.pending = new Uint8Array(N); // improvement under construction
    this.road = new Uint8Array(N);
    this.cities = [];
    this.units = [];
    this.players = [];
    this.wonders = {};
    this.turn = 1;
    this.current = 0;
    this.nextId = 1;
    this.over = null;
    this.chronicle = [];
    this.rng = new Rng(this.seed ^ 0x6a3b);
    this._ver = 0;
    if (opts.restore) return;
    this.setup();
  }

  // -------------------------------------------------------------------------
  // Setup

  setup() {
    const { starts, villages } = this.map;
    this.opts.players.forEach((spec, k) => {
      const people = PEOPLES[spec.people % PEOPLES.length];
      const p = {
        id: k + 1,
        name: spec.name || people.name,
        by: spec.by || '', // the person who leads them, in online games
        people: spec.people % PEOPLES.length,
        culture: people.culture,
        color: spec.color || people.color,
        ai: !!spec.ai,
        difficulty: spec.difficulty || 'normal',
        coins: DIFFICULTY[spec.ai ? spec.difficulty || 'normal' : 'normal'].startCoins,
        techs: ['agriculture', people.tech],
        age: 0,
        alive: true,
        capital: 0,
        rel: {},
        kills: 0,
        losses: 0,
        score: 0,
        bonus: 0,
      };
      this.players.push(p);
    });
    for (const p of this.players) for (const q of this.players) if (p !== q) p.rel[q.id] = 'peace';
    this.players.forEach((p, k) => {
      const s = starts[k];
      const c = this.addCity(p.id, s.x, s.y, { capital: true });
      p.capital = c.id;
      this.addUnit(p.id, 'infantry', s.x, s.y, 0);
    });
    villages.forEach((v, k) => {
      const c = this.addCity(0, v.x, v.y);
      c.name = townName(this.rng.int(0, CULTURES.length - 1), nameRng(this.seed, 9000 + k));
      c.village = true;
    });
    for (const p of this.players) this.updateAge(p, true);
    this.startTurn(this.players[0]);
  }

  // -------------------------------------------------------------------------
  // Lookups

  player(id) {
    return this.players[id - 1];
  }

  get me() {
    return this.players[this.current];
  }

  idx(x, y) {
    return y * this.W + x;
  }

  inside(x, y) {
    return x >= 0 && y >= 0 && x < this.W && y < this.H;
  }

  /** Bump after any change; caches below key on it. */
  touch() {
    this._ver++;
  }

  cityAt(i) {
    if (this._cityVer !== this._ver) {
      const m = new Map();
      for (const c of this.cities) if (c.alive) m.set(c.y * this.W + c.x, c);
      this._cityMap = m;
      this._cityVer = this._ver;
    }
    return this._cityMap.get(i) || null;
  }

  city(id) {
    return this.cities.find((c) => c.id === id) || null;
  }

  unit(id) {
    return this.units.find((u) => u.id === id) || null;
  }

  unitGrid() {
    if (this._unitVer !== this._ver) {
      const m = new Map();
      for (const u of this.units) m.set(u.y * this.W + u.x, u);
      this._unitMap = m;
      this._unitVer = this._ver;
    }
    return this._unitMap;
  }

  unitAt(x, y) {
    return this.unitGrid().get(y * this.W + x) || null;
  }

  /** Tiles next to an enemy of player `pid` (zone of control). */
  zocGrid(pid) {
    const key = `${pid}:${this._ver}`;
    if (this._zocKey === key) return this._zoc;
    const z = (this._zocBuf ||= new Uint8Array(this.W * this.H));
    z.fill(0);
    for (const u of this.units) {
      if (u.owner === pid || !this.atWar(pid, u.owner) || UNIT_CLASSES[u.cls].settler) continue;
      for (const [dx, dy] of D8) {
        const x = u.x + dx;
        const y = u.y + dy;
        if (this.inside(x, y)) z[y * this.W + x] = 1;
      }
    }
    this._zoc = z;
    this._zocKey = key;
    return z;
  }

  atWar(a, b) {
    if (a === b) return false;
    if (!a || !b) return true; // the wilds (neutral villages) are open to all
    return this.player(a).rel[b] === 'war';
  }

  citiesOf(pid) {
    return this.cities.filter((c) => c.alive && c.owner === pid);
  }

  unitsOf(pid) {
    return this.units.filter((u) => u.owner === pid);
  }

  has(pid, tech) {
    return this.player(pid).techs.includes(tech);
  }

  // -------------------------------------------------------------------------
  // Creation

  addCity(owner, x, y, { capital = false } = {}) {
    const p = owner ? this.player(owner) : null;
    const id = this.nextId++;
    const c = {
      id,
      owner,
      x,
      y,
      name: p ? townName(p.culture, nameRng(this.seed, id * 31 + 7)) : '',
      size: 1,
      growth: 0,
      capital,
      founded: this.turn,
      buildings: [],
      wonders: [],
      rewards: [],
      choice: null,
      coinBonus: 0,
      growthBonus: 0,
      glory: 0,
      drill: false,
      village: false,
      alive: true,
    };
    this.cities.push(c);
    this.touch();
    this.claimBorders(c);
    return c;
  }

  addUnit(owner, cls, x, y, age = null, { vet = false } = {}) {
    const p = this.player(owner);
    const c = UNIT_CLASSES[cls];
    const u = {
      id: this.nextId++,
      owner,
      cls,
      age: age ?? p.age,
      x,
      y,
      hp: c.hp + (vet ? VETERAN_HP : 0),
      maxHp: c.hp + (vet ? VETERAN_HP : 0),
      mp: 0,
      acted: true,
      moved: true,
      busy: true,
      rested: false,
      kills: 0,
      vet,
      embarked: !c.naval && isWater(this.terrain[y * this.W + x]) && !this.cityAt(y * this.W + x),
    };
    this.units.push(u);
    this.touch();
    return u;
  }

  unitName(u) {
    return UNIT_NAMES[u.cls][u.age];
  }

  // -------------------------------------------------------------------------
  // Borders: a city claims the unclaimed land round it, further as it grows.

  claimBorders(c) {
    const ci = c.y * this.W + c.x;
    if (!c.owner) {
      // Villages hold their own tile only.
      this.claim[ci] = c.id;
      return [];
    }
    const r = borderRadius(c.size, this.has(c.owner, 'law'));
    const got = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = c.x + dx;
        const y = c.y + dy;
        if (!this.inside(x, y)) continue;
        const i = y * this.W + x;
        if (i !== ci) {
          // Never take another people's land, or a sister city's.
          if (this.owner[i] && this.owner[i] !== c.owner) continue;
          if (this.claim[i] >= 0 && this.claim[i] !== c.id && this.owner[i] === c.owner) continue;
          if (this.cityAt(i)) continue;
          // Open ocean beyond the shore stays unclaimed.
          if (this.terrain[i] === T.OCEAN && Math.max(Math.abs(dx), Math.abs(dy)) > 1) continue;
        }
        if (this.owner[i] !== c.owner || this.claim[i] !== c.id) got.push(i);
        this.owner[i] = c.owner;
        this.claim[i] = c.id;
      }
    }
    this.touch();
    return got;
  }

  tilesOf(c) {
    const out = [];
    const r = 4;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = c.x + dx;
        const y = c.y + dy;
        if (!this.inside(x, y)) continue;
        const i = y * this.W + x;
        if (this.claim[i] === c.id) out.push(i);
      }
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Economy

  /**
   * The improvements a city works (as many as it has hands for), the most
   * rewarding first. Returns [{ i, growth, coin }].
   */
  worked(c) {
    const p = this.player(c.owner);
    const plough = p.techs.includes('plough');
    const fert = p.techs.includes('fertilizer');
    const iron = p.techs.includes('iron');
    const steam = p.techs.includes('steam');
    const windmill = c.buildings.includes('windmill');
    const harbor = c.buildings.includes('harbor');
    const out = [];
    for (const i of this.tilesOf(c)) {
      const k = this.imp[i];
      if (!k) continue;
      const t = this.terrain[i];
      const r = this.resource[i];
      let growth = 0;
      let coin = 0;
      if (k === IMP.FARM) growth = 1 + (t === T.MEADOW || t === T.RIVER ? 1 : 0) + (plough ? 1 : 0) + (fert ? 1 : 0) + (windmill ? 1 : 0);
      else if (k === IMP.LUMBER) {
        coin = 1;
        growth = r === RES.HERBS ? 1 : 0;
      } else if (k === IMP.FISHING) {
        growth = 1 + (r === RES.FISH ? 1 : 0) + (harbor ? 1 : 0);
        coin = 1;
      } else if (k === IMP.MINE) {
        coin = 2 + (r === RES.IRON && iron ? 2 : 0) + (r === RES.MARBLE || r === RES.GEMS ? 2 : 0) + (r === RES.COAL && steam ? 3 : 0);
      }
      out.push({ i, growth, coin });
    }
    out.sort((a, b) => b.growth + b.coin * 1.1 - (a.growth + a.coin * 1.1));
    return out.slice(0, workers(c.size));
  }

  /** Improvements a city has (worked or not). */
  improvedCount(c) {
    let n = 0;
    for (const i of this.tilesOf(c)) if (this.imp[i]) n++;
    return n;
  }

  /** Growth a city gains each turn. */
  growthOf(c) {
    const p = this.player(c.owner);
    let g = 1 + c.growthBonus;
    for (const w of this.worked(c)) g += w.growth;
    for (const b of c.buildings) g += BUILDINGS[b]?.growth || 0;
    if (c.buildings.includes('temple') && this.wonderOwner('stones') === c.owner) g += 1;
    if (this.wonderOwner('cathedral') === c.owner) g += 2;
    if (p.techs.includes('sanitation')) g += 2;
    return g;
  }

  coinsOf(c) {
    const p = this.player(c.owner);
    let k = 1 + Math.ceil(c.size / 2) + (c.capital ? 2 : 0) + c.coinBonus;
    for (const w of this.worked(c)) k += w.coin;
    for (const b of c.buildings) k += BUILDINGS[b]?.coin || 0;
    if (c.buildings.includes('factory') && this.wonderOwner('exhibition') === c.owner) k += 3;
    if (c.wonders.includes('colossus')) k += 3;
    if (c.wonders.includes('palace')) k += 6;
    if (this.wonderOwner('ziggurat') === c.owner) k += 1;
    if (p.techs.includes('guilds')) k += 1;
    if (p.techs.includes('radio')) k += 2;
    return k;
  }

  /** Coins a turn spent on soldiers beyond the free ones. */
  upkeepOf(pid) {
    // The cheapest soldiers are the free ones; the rest pay by their age.
    const ages = this.units.filter((u) => u.owner === pid && !UNIT_CLASSES[u.cls].settler).map((u) => u.age).sort((a, b) => a - b);
    let k = 0;
    for (let n = freeUnits(this.citiesOf(pid).length); n < ages.length; n++) k += upkeep(ages[n]);
    return k;
  }

  incomeOf(pid) {
    const p = this.player(pid);
    let k = 0;
    for (const c of this.citiesOf(pid)) k += this.coinsOf(c);
    if (p.ai) k += DIFFICULTY[p.difficulty]?.coins || 0;
    k -= this.upkeepOf(pid);
    return Math.max(1, k);
  }

  wonderOwner(key) {
    const id = this.wonders[key];
    if (!id) return 0;
    const c = this.city(id);
    return c && c.alive ? c.owner : 0;
  }

  techCost(pid, key) {
    const t = TECH[key];
    const p = this.player(pid);
    const n = this.citiesOf(pid).length;
    let disc = 0;
    for (const c of this.citiesOf(pid)) {
      if (c.buildings.includes('library')) disc += 0.1;
      if (c.buildings.includes('university')) disc += 0.15;
    }
    disc = Math.min(0.3, disc) + (this.wonderOwner('library') === pid ? 0.1 : 0);
    void p;
    return Math.max(1, Math.round(TECH_BASE[t.age] * (1 + 0.3 * Math.max(0, n - 1)) * (1 - disc)));
  }

  canResearch(pid, key) {
    const p = this.player(pid);
    const t = TECH[key];
    return t && !p.techs.includes(key) && t.age <= p.age;
  }

  updateAge(p, quiet = false) {
    let age = 0;
    for (let a = 0; a < AGES.length - 1; a++) {
      const n = TECHS.filter((t) => t.age === a && p.techs.includes(t.key)).length;
      if (n >= techsNeeded(a)) age = a + 1;
      else break;
    }
    if (age > p.age) {
      p.age = age;
      if (!quiet) {
        const first = !this.players.some((q) => q !== p && q.age >= age);
        this.log(`${p.name} entered the ${AGES[age].name}${first ? ' — the first people to do so' : ''}.`, { pid: p.id, kind: 'age' });
        return { t: 'age', pid: p.id, age, first };
      }
    }
    return null;
  }

  log(text, extra = {}) {
    this.chronicle.push({ turn: this.turn, text, ...extra });
    if (this.chronicle.length > 400) this.chronicle.splice(0, 100);
  }

  // -------------------------------------------------------------------------
  // Turns

  startTurn(p) {
    const ev = [{ t: 'turn', pid: p.id, turn: this.turn }];
    // Improvements finish.
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i] && this.owner[i] === p.id) {
        this.imp[i] = this.pending[i];
        this.pending[i] = 0;
        ev.push({ t: 'improved', i, kind: this.imp[i] });
      }
    }
    // Units standing in other peoples' cities take them.
    for (const u of this.unitsOf(p.id)) {
      const c = this.cityAt(u.y * this.W + u.x);
      if (c && c.owner !== p.id && this.atWar(p.id, c.owner) && !UNIT_CLASSES[u.cls].settler && !UNIT_CLASSES[u.cls].naval) ev.push(...this.capture(c, p.id));
    }
    // Cities grow and pay.
    for (const c of this.citiesOf(p.id)) {
      c.growth += this.growthOf(c);
      while (c.growth >= growthNeeded(c.size)) {
        c.growth -= growthNeeded(c.size);
        c.size++;
        const tiles = this.claimBorders(c);
        ev.push({ t: 'grow', city: c.id, size: c.size, tiles });
        if (!c.choice) {
          const opts = rewardsFor(c.size);
          c.choice = opts;
          if (p.ai) ev.push(...this.chooseReward(c.id, this.aiReward(c, opts), true));
        }
      }
    }
    const income = this.incomeOf(p.id);
    p.coins += income;
    ev.push({ t: 'income', pid: p.id, coins: income });
    // Units: fresh moves; rest heals.
    const medic = p.techs.includes('medicine') ? 2 : 1;
    for (const u of this.unitsOf(p.id)) {
      const i = u.y * this.W + u.x;
      if (!u.busy) {
        const city = this.cityAt(i);
        const heal = (city && city.owner === p.id ? 4 : this.owner[i] === p.id ? 3 : 2) * medic;
        if (u.hp < u.maxHp) {
          u.hp = Math.min(u.maxHp, u.hp + heal);
          ev.push({ t: 'heal', unit: u.id, hp: u.hp });
        }
      }
      u.rested = !u.busy;
      u.busy = false;
      u.acted = false;
      u.moved = false;
      u.embarked = !UNIT_CLASSES[u.cls].naval && isWater(this.terrain[i]) && !this.cityAt(i);
      u.mp = unitMoves(this, u);
    }
    this.touch();
    this.updateScores();
    return ev;
  }

  /** The current player ends their turn; returns the events of the next player's start. */
  endTurn() {
    if (this.over) return [];
    const n = this.players.length;
    let k = this.current;
    let wrapped = false;
    for (let step = 0; step < n; step++) {
      k = (k + 1) % n;
      if (k === 0) wrapped = true; // a new round begins with the first people
      if (this.players[k].alive) break;
    }
    if (!this.players[k].alive) return [];
    const ev = [];
    if (wrapped) {
      this.turn++;
      if (this.opts.turns && this.turn > this.opts.turns) return this.finish();
    }
    this.current = k;
    ev.push(...this.startTurn(this.players[k]));
    return ev;
  }

  finish() {
    this.updateScores();
    const ranked = this.players.filter((p) => p.alive).sort((a, b) => b.score - a.score);
    const w = ranked[0];
    this.over = { winner: w ? w.id : 0, reason: 'glory', turn: this.turn };
    this.log(`The age of reckoning: ${w ? w.name : 'no one'} won with ${w ? w.score : 0} glory.`, { kind: 'end' });
    return [{ t: 'over', winner: this.over.winner, reason: 'glory' }];
  }

  checkConquest() {
    const alive = this.players.filter((p) => p.alive);
    if (alive.length === 1 && !this.over) {
      this.over = { winner: alive[0].id, reason: 'conquest', turn: this.turn };
      this.log(`${alive[0].name} rule the known world.`, { kind: 'end' });
      return [{ t: 'over', winner: alive[0].id, reason: 'conquest' }];
    }
    return [];
  }

  // -------------------------------------------------------------------------
  // Commands (for the current player). Each returns events.

  /** Run a command by name for the current player; returns its events. */
  run([name, ...args]) {
    if (!COMMANDS.includes(name)) fail('No such command.');
    if (args.some((a) => typeof a !== 'number' && typeof a !== 'string' && typeof a !== 'boolean')) fail('Bad command.');
    if (this.over) fail('The game is over.');
    return this[name](...args.slice(0, name === 'chooseReward' ? 2 : 3));
  }

  /** A person leaves the table: the computer plays their people from here. */
  handOver(pid) {
    const p = this.player(pid);
    if (!p || p.ai) return [];
    p.ai = true;
    for (const c of this.citiesOf(p.id)) if (c.choice) this.chooseReward(c.id, this.aiReward(c, c.choice), true);
    this.log(`The ${p.name} are now led by the computer.`, { pid: p.id, kind: 'leave' });
    return [{ t: 'handover', pid: p.id }];
  }

  /** A short fingerprint of the whole state, to check that two copies agree. */
  hash() {
    let h = 2166136261;
    const mix = (v) => {
      h = Math.imul(h ^ (v | 0), 16777619);
    };
    mix(this.turn);
    mix(this.current);
    for (const p of this.players) [p.coins, p.techs.length, p.age, p.kills, p.alive ? 1 : 0].forEach(mix);
    for (const c of this.cities) [c.id, c.owner, c.size, c.growth, c.buildings.length].forEach(mix);
    for (const u of this.units) [u.id, u.owner, u.x, u.y, u.hp, u.age].forEach(mix);
    for (let i = 0; i < this.owner.length; i++) if (this.owner[i]) mix(i * 16 + this.owner[i] + this.imp[i] * 7);
    return h >>> 0;
  }

  mine(unit) {
    if (!unit) fail('No such unit.');
    if (unit.owner !== this.me.id) fail('Not your unit.');
    if (this.over) fail('The game is over.');
  }

  /** Tiles a unit can move to (for the screen). */
  movesOf(u) {
    return reachable(this, u);
  }

  move(unitId, x, y) {
    const u = this.unit(unitId);
    this.mine(u);
    if (!this.inside(x, y)) fail('Outside the map.');
    const to = y * this.W + x;
    const reach = reachable(this, u);
    const r = reach.get(to);
    if (!r || !r.end) fail('The unit cannot get there this turn.');
    const path = routeTo(reach, to);
    const left = mpAfter(this, u, reach, to);
    const from = { x: u.x, y: u.y };
    u.x = x;
    u.y = y;
    const wasEmb = u.embarked;
    const c = UNIT_CLASSES[u.cls];
    u.embarked = !c.naval && isWater(this.terrain[to]) && !this.cityAt(to);
    u.mp = u.embarked !== wasEmb ? 0 : left;
    u.moved = true;
    u.busy = true;
    this.touch();
    const ev = [{ t: 'move', unit: u.id, from, path, embarked: u.embarked }];
    const city = this.cityAt(to);
    if (city && city.owner !== u.owner) ev.push({ t: 'occupy', unit: u.id, city: city.id, hit: city.owner, x, y });
    return ev;
  }

  attack(unitId, x, y) {
    const a = this.unit(unitId);
    this.mine(a);
    const b = this.unitAt(x, y);
    if (!b) fail('Nothing to attack there.');
    if (!this.atWar(a.owner, b.owner)) fail('You are not at war with them.');
    if (!canAttack(this, a, b)) fail('Out of reach.');
    const r = preview(this, a, b);
    const ev = [];
    b.hp -= r.dmg;
    a.acted = true;
    a.busy = true;
    if (!UNIT_CLASSES[a.cls].skirmish) a.mp = 0;
    else a.mp = Math.max(0, a.mp - 1);
    ev.push({ t: 'attack', unit: a.id, target: b.id, from: { x: a.x, y: a.y }, to: { x, y }, dmg: r.dmg, ret: 0, by: a.owner, hit: b.owner, age: a.age, far: UNIT_CLASSES[a.cls].range > 1 });
    if (b.hp <= 0) {
      this.kill(b, a);
      ev.push({ t: 'die', unit: b.id, x, y, by: a.id, hit: b.owner, cls: b.cls, age: b.age });
      // Melee victors advance into the tile they cleared.
      const ca = UNIT_CLASSES[a.cls];
      const i = y * this.W + x;
      const land = !isWater(this.terrain[i]) || this.cityAt(i);
      if (ca.range === 1 && !ca.naval && !a.embarked && land && this.terrain[i] !== T.PEAK) {
        const from = { x: a.x, y: a.y };
        a.x = x;
        a.y = y;
        a.mp = UNIT_CLASSES[a.cls].skirmish ? a.mp : 0;
        ev.push({ t: 'move', unit: a.id, from, path: [i], advance: true });
        const city = this.cityAt(i);
        if (city && city.owner !== a.owner) ev.push({ t: 'occupy', unit: a.id, city: city.id, hit: city.owner, x, y });
      }
    } else if (r.ret > 0) {
      a.hp -= r.ret;
      ev[0].ret = r.ret;
      if (a.hp <= 0) {
        this.kill(a, b);
        ev.push({ t: 'die', unit: a.id, x: a.x, y: a.y, by: b.id, hit: a.owner, cls: a.cls, age: a.age });
      }
    }
    this.touch();
    return ev;
  }

  kill(victim, by) {
    this.units = this.units.filter((u) => u !== victim);
    const pv = this.player(victim.owner);
    pv.losses++;
    if (by) {
      by.kills++;
      this.player(by.owner).kills++;
      if (!by.vet && by.kills >= VETERAN_KILLS) {
        by.vet = true;
        by.maxHp += VETERAN_HP;
        by.hp = Math.min(by.maxHp, by.hp + VETERAN_HP);
      }
    }
    this.touch();
  }

  capture(c, pid) {
    const old = c.owner;
    const p = this.player(pid);
    const ev = [];
    const wasCapital = c.capital;
    c.owner = pid;
    c.capital = false;
    c.choice = null;
    if (c.village) {
      c.village = false;
      c.name = c.name || townName(p.culture, nameRng(this.seed, c.id * 31 + 7));
      this.log(`${p.name} won over the village of ${c.name}.`, { pid, kind: 'village', x: c.x, y: c.y });
    } else {
      if (c.size > 1) c.size--;
      c.growth = 0;
      c.buildings = c.buildings.filter((b) => b !== 'walls' || this.rng.chance(0.5));
      this.log(`${p.name} took ${c.name}${old ? ` from ${this.player(old).name}` : ''}.`, { pid, kind: 'capture', x: c.x, y: c.y });
    }
    // The city's land changes hands with it.
    for (let i = 0; i < this.claim.length; i++) {
      if (this.claim[i] === c.id) {
        this.owner[i] = pid;
        this.pending[i] = 0;
      }
    }
    this.claimBorders(c);
    ev.push({ t: 'capture', city: c.id, from: old, to: pid });
    if (old) {
      const po = this.player(old);
      const left = this.citiesOf(old);
      if (wasCapital && left.length) {
        const nc = left.reduce((a, b) => (b.size > a.size ? b : a));
        nc.capital = true;
        po.capital = nc.id;
      }
      if (!left.length) ev.push(...this.eliminate(po, p));
    }
    this.touch();
    ev.push(...this.checkConquest());
    return ev;
  }

  eliminate(po, by) {
    po.alive = false;
    this.units = this.units.filter((u) => u.owner !== po.id);
    for (let i = 0; i < this.owner.length; i++) if (this.owner[i] === po.id) this.owner[i] = 0;
    this.log(`${po.name} ${by ? `fell to ${by.name}` : 'are no more'}.`, { pid: po.id, kind: 'fall' });
    this.touch();
    return [{ t: 'eliminated', pid: po.id, by: by ? by.id : 0 }];
  }

  buyUnit(cityId, cls) {
    const c = this.city(cityId);
    const p = this.me;
    if (!c || c.owner !== p.id) fail('Not your city.');
    const def = UNIT_CLASSES[cls];
    if (!def) fail('No such unit.');
    if (def.tech && !p.techs.includes(def.tech)) fail(`Needs ${TECH[def.tech].name}.`);
    if (c.trained === this.turn) fail('This city has trained a unit this turn.');
    let x = c.x;
    let y = c.y;
    if (def.naval) {
      // Warships are launched onto the water next to the city.
      const w = this.coastTile(c);
      if (w < 0) fail('This city has no coast.');
      x = w % this.W;
      y = (w / this.W) | 0;
      if (this.unitAt(x, y)) fail('The harbour water is taken.');
    } else if (this.unitAt(x, y)) {
      // The city is guarded: the new unit musters just outside.
      const i = this.musterTile(c);
      if (i < 0) fail('There is no room round the city.');
      x = i % this.W;
      y = (i / this.W) | 0;
    }
    const cost = this.unitPrice(c, cls);
    if (p.coins < cost) fail('Not enough coins.');
    p.coins -= cost;
    const vet = (c.buildings.includes('barracks') || c.drill) && !def.settler && !def.naval;
    const u = this.addUnit(p.id, cls, x, y, p.age, { vet });
    c.trained = this.turn;
    return [{ t: 'spawn', unit: u.id, city: c.id }];
  }

  /** A free tile of dry land beside a city, or -1. */
  musterTile(c) {
    for (const [dx, dy] of D8) {
      const x = c.x + dx;
      const y = c.y + dy;
      const i = y * this.W + x;
      if (!this.inside(x, y) || this.unitAt(x, y) || this.cityAt(i)) continue;
      if (isWater(this.terrain[i]) || this.terrain[i] === T.PEAK) continue;
      if (this.owner[i] && this.owner[i] !== c.owner) continue;
      return i;
    }
    return -1;
  }

  unitPrice(c, cls) {
    const p = this.player(c.owner);
    let cost = unitCost(cls, p.age, this.citiesOf(p.id).length);
    if (UNIT_CLASSES[cls].naval) {
      if (c.buildings.includes('harbor')) cost -= 1;
      if (this.wonderOwner('colossus') === p.id) cost -= 2;
    }
    return Math.max(1, cost);
  }

  coastTile(c) {
    let best = -1;
    for (const [dx, dy] of D8) {
      const x = c.x + dx;
      const y = c.y + dy;
      if (!this.inside(x, y)) continue;
      const i = y * this.W + x;
      const t = this.terrain[i];
      if (t === T.COAST || t === T.LAKE || t === T.OCEAN) {
        if (!this.unitAt(x, y)) return i;
        best = i;
      }
    }
    return best;
  }

  buyBuilding(cityId, key) {
    const c = this.city(cityId);
    const p = this.me;
    if (!c || c.owner !== p.id) fail('Not your city.');
    const b = BUILDINGS[key];
    if (!b) fail('No such building.');
    if (c.buildings.includes(key)) fail('Already built.');
    if (b.tech && !p.techs.includes(b.tech)) fail(`Needs ${TECH[b.tech].name}.`);
    if (b.coastal && this.coastTile(c) < 0) fail('Only by the water.');
    if (p.coins < b.cost) fail('Not enough coins.');
    p.coins -= b.cost;
    c.buildings.push(key);
    this.touch();
    return [{ t: 'build', city: c.id, key }];
  }

  buyWonder(cityId, key) {
    const c = this.city(cityId);
    const p = this.me;
    if (!c || c.owner !== p.id) fail('Not your city.');
    const w = WONDERS[key];
    if (!w) fail('No such wonder.');
    if (this.wonders[key]) fail('Already built somewhere in the world.');
    if (w.tech && !p.techs.includes(w.tech)) fail(`Needs ${TECH[w.tech].name}.`);
    if (p.coins < w.cost) fail('Not enough coins.');
    p.coins -= w.cost;
    this.wonders[key] = c.id;
    c.wonders.push(key);
    const ev = [{ t: 'wonder', city: c.id, key }];
    if (key === 'library') {
      const free = TECHS.find((t) => this.canResearch(p.id, t.key));
      if (free) {
        p.techs.push(free.key);
        ev.push({ t: 'tech', pid: p.id, key: free.key, free: true });
        const a = this.updateAge(p);
        if (a) ev.push(a);
      }
    }
    this.log(`${p.name} completed the ${w.name} in ${c.name}.`, { pid: p.id, kind: 'wonder', x: c.x, y: c.y });
    this.touch();
    return ev;
  }

  canImprove(pid, i, kind) {
    const def = IMPROVEMENTS[kind];
    if (!def) return 'No such improvement.';
    if (this.owner[i] !== pid) return 'Only on your own land.';
    if (this.cityAt(i)) return 'Not on a city.';
    if (this.imp[i] || this.pending[i]) return 'Already worked.';
    if (def.tech && !this.has(pid, def.tech)) return `Needs ${TECH[def.tech].name}.`;
    const t = this.terrain[i];
    if (!def.on.includes(t)) return `Not on ${TERRAIN[t].name.toLowerCase()}.`;
    if (kind === IMP.FARM && t === T.DESERT && this.world.waterDist[i] > 1) return 'Desert farms need water nearby.';
    if (kind === IMP.FISHING) {
      // Fishing grounds must touch the city's land.
      const x = i % this.W;
      const y = (i / this.W) | 0;
      let shore = false;
      for (const [dx, dy] of D8) {
        const xx = x + dx;
        const yy = y + dy;
        if (this.inside(xx, yy) && !isWater(this.terrain[yy * this.W + xx])) shore = true;
      }
      if (!shore) return 'Too far from the shore.';
    }
    return null;
  }

  /** Improvements possible on tile i for player pid. */
  improvementsFor(pid, i) {
    const out = [];
    for (let k = 1; k < IMPROVEMENTS.length; k++) if (!this.canImprove(pid, i, k)) out.push(k);
    return out;
  }

  improve(x, y, kind) {
    const p = this.me;
    const i = y * this.W + x;
    const why = this.canImprove(p.id, i, kind);
    if (why) fail(why);
    const def = IMPROVEMENTS[kind];
    if (p.coins < def.cost) fail('Not enough coins.');
    p.coins -= def.cost;
    this.pending[i] = kind;
    this.touch();
    return [{ t: 'improving', i, kind }];
  }

  pillage(unitId) {
    const u = this.unit(unitId);
    this.mine(u);
    const i = u.y * this.W + u.x;
    if (!this.imp[i] || !this.owner[i] || !this.atWar(u.owner, this.owner[i])) fail('Nothing of the enemy to pillage here.');
    if (u.acted) fail('This unit has already acted.');
    this.imp[i] = 0;
    u.acted = true;
    u.mp = 0;
    u.busy = true;
    this.me.coins += 2;
    this.touch();
    return [{ t: 'pillage', unit: u.id, i, hit: this.owner[i], x: u.x, y: u.y }];
  }

  research(key) {
    const p = this.me;
    if (!this.canResearch(p.id, key)) fail('That cannot be studied now.');
    const cost = this.techCost(p.id, key);
    if (p.coins < cost) fail('Not enough coins.');
    p.coins -= cost;
    p.techs.push(key);
    const ev = [{ t: 'tech', pid: p.id, key }];
    const a = this.updateAge(p);
    if (a) ev.push(a);
    if (key === 'law') for (const c of this.citiesOf(p.id)) ev.push({ t: 'borders', city: c.id, tiles: this.claimBorders(c) });
    if (key === 'wheel' || key === 'railways') this.buildRoads(p.id);
    this.touch();
    return ev;
  }

  canFound(u) {
    if (!UNIT_CLASSES[u.cls].settler) return 'Only settlers found cities.';
    const i = u.y * this.W + u.x;
    if (!canHoldCity(this.terrain[i])) return 'A city cannot stand here.';
    if (this.owner[i] && this.owner[i] !== u.owner) return 'This land belongs to another people.';
    for (const c of this.cities) {
      if (c.alive && dist(c, u) < CITY_SPACING) return 'Too close to another city.';
    }
    return null;
  }

  found(unitId) {
    const u = this.unit(unitId);
    this.mine(u);
    const why = this.canFound(u);
    if (why) fail(why);
    this.units = this.units.filter((q) => q !== u);
    const c = this.addCity(u.owner, u.x, u.y);
    this.log(`${this.me.name} founded ${c.name}.`, { pid: u.owner, kind: 'found', x: c.x, y: c.y });
    if (this.has(u.owner, 'wheel')) this.buildRoads(u.owner);
    this.touch();
    return [{ t: 'found', city: c.id, unit: u.id }];
  }

  disband(unitId) {
    const u = this.unit(unitId);
    this.mine(u);
    this.units = this.units.filter((q) => q !== u);
    this.touch();
    return [{ t: 'disband', unit: u.id }];
  }

  upgrade(unitId) {
    const u = this.unit(unitId);
    this.mine(u);
    const p = this.me;
    if (u.age >= p.age) fail('Already of your age.');
    const c = this.cityAt(u.y * this.W + u.x);
    if (!c || c.owner !== p.id) fail('Units are upgraded in your cities.');
    const cost = upgradeCost(u.cls, u.age, p.age);
    if (p.coins < cost) fail('Not enough coins.');
    p.coins -= cost;
    const frac = u.hp / u.maxHp;
    u.age = p.age;
    u.hp = Math.max(1, Math.round(u.maxHp * frac));
    u.mp = 0;
    u.busy = true;
    this.touch();
    return [{ t: 'upgrade', unit: u.id }];
  }

  chooseReward(cityId, key, auto = false) {
    const c = this.city(cityId);
    if (!c || !c.choice) fail('Nothing to choose.');
    if (!auto && c.owner !== this.me.id) fail('Not your city.');
    if (!c.choice.includes(key)) fail('Not one of the choices.');
    const p = this.player(c.owner);
    c.choice = null;
    c.rewards.push(key);
    const ev = [{ t: 'reward', city: c.id, key }];
    const free = (cls, vet = false) => {
      if (this.unitAt(c.x, c.y)) {
        // Room beside the city, or its worth in coins.
        const i = this.musterTile(c);
        if (i < 0) p.coins += unitCost(cls, p.age);
        else ev.push({ t: 'spawn', unit: this.addUnit(p.id, cls, i % this.W, (i / this.W) | 0, p.age, { vet }).id, city: c.id });
        return;
      }
      const u = this.addUnit(p.id, cls, c.x, c.y, p.age, { vet });
      ev.push({ t: 'spawn', unit: u.id, city: c.id });
    };
    switch (key) {
      case 'craftsmen': c.coinBonus += 1; break;
      case 'watch': free('infantry'); break;
      case 'granary': c.growthBonus += 1; break;
      case 'palisade': if (c.buildings.includes('walls')) c.coinBonus += 2; else c.buildings.push('walls'); break;
      case 'workshop': c.coinBonus += 1; break;
      case 'recruits': free(p.techs.includes('archery') ? 'archer' : 'infantry'); break;
      case 'festival': c.growthBonus += 1; c.glory += 20; break;
      case 'garrison': free(this.bestUnit(p.id), true); break;
      case 'guild': c.coinBonus += 2; break;
      case 'drill': c.drill = true; break;
      case 'prosperity': c.coinBonus += 1; break;
      case 'monument': c.glory += 60; break;
      case 'harvest': c.growthBonus += 1; break;
      default: break;
    }
    this.touch();
    return ev;
  }

  bestUnit(pid) {
    const p = this.player(pid);
    if (p.techs.includes('riding')) return 'cavalry';
    if (p.techs.includes('archery')) return 'archer';
    return 'infantry';
  }

  aiReward(c, opts) {
    // Coins early, soldiers when threatened (decided in the AI module if present).
    if (this.aiPick) return this.aiPick(this, c, opts);
    return opts[0];
  }

  declareWar(target) {
    const p = this.me;
    const q = this.player(target);
    if (!q || !q.alive || q === p) fail('No such people.');
    if (p.rel[q.id] === 'war') fail('Already at war.');
    p.rel[q.id] = 'war';
    q.rel[p.id] = 'war';
    if (p.offers) delete p.offers[q.id];
    if (q.offers) delete q.offers[p.id];
    this.log(`${p.name} declared war on ${q.name}.`, { pid: p.id, kind: 'war', other: q.id });
    this.touch();
    return [{ t: 'war', a: p.id, b: q.id }];
  }

  /**
   * Offer peace. A computer people answers at once (acceptPeace decides);
   * a person finds the offer waiting at the start of their turn.
   */
  offerPeace(target) {
    const p = this.me;
    const q = this.player(target);
    if (!q || p.rel[q.id] !== 'war') fail('Not at war.');
    if (p.offers?.[q.id]) return this.answerPeace(q.id, true);
    if (!q.ai) {
      q.offers ||= {};
      q.offers[p.id] = this.turn;
      return [{ t: 'peace-offer', a: p.id, b: q.id }];
    }
    if (this.acceptPeace && !this.acceptPeace(this, q, p)) return [{ t: 'peace-refused', a: p.id, b: q.id }];
    return this.makePeace(p, q);
  }

  /** Answer a waiting offer of peace from another people. */
  answerPeace(from, yes) {
    const p = this.me;
    const q = this.player(from);
    if (!p.offers?.[from]) fail('No such offer.');
    delete p.offers[from];
    if (!yes || !q.alive || p.rel[from] !== 'war') return [{ t: 'peace-refused', a: from, b: p.id }];
    return this.makePeace(p, q);
  }

  makePeace(p, q) {
    p.rel[q.id] = 'peace';
    q.rel[p.id] = 'peace';
    if (q.offers) delete q.offers[p.id];
    this.log(`${p.name} and ${q.name} made peace.`, { pid: p.id, kind: 'peace', other: q.id });
    this.touch();
    return [{ t: 'peace', a: p.id, b: q.id }];
  }

  // -------------------------------------------------------------------------
  // Roads: once a people knows the Wheel, roads join each city to its nearest
  // neighbour of the same people, over their own or unclaimed land.

  buildRoads(pid) {
    const cities = this.citiesOf(pid);
    const { W, H } = this;
    for (const c of cities) {
      let best = null;
      let bd = Infinity;
      for (const o of cities) {
        if (o === c) continue;
        const d = dist(c, o);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      if (!best || bd > 14) continue;
      // Straight-ish walk with detours round water: greedy A* on 8 directions.
      const path = this.roadPath(c, best, pid);
      for (const i of path) this.road[i] = 1;
    }
    void W;
    void H;
    this.touch();
  }

  roadPath(a, b, pid) {
    const { W, H } = this;
    const start = a.y * W + a.x;
    const goal = b.y * W + b.x;
    const open = [[start, 0]];
    const g = new Map([[start, 0]]);
    const from = new Map();
    let n = 0;
    while (open.length && n++ < 4000) {
      open.sort((p, q) => q[1] - p[1]);
      const [cur] = open.pop();
      if (cur === goal) break;
      const cx = cur % W;
      const cy = (cur / W) | 0;
      for (const [dx, dy] of D8) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        const t = this.terrain[ni];
        if (isWater(t) || t === T.PEAK) continue;
        if (this.owner[ni] && this.owner[ni] !== pid) continue;
        const cost = TERRAIN[t].move + (dx && dy ? 0.4 : 0);
        const ng = g.get(cur) + cost;
        if (g.has(ni) && g.get(ni) <= ng) continue;
        g.set(ni, ng);
        from.set(ni, cur);
        const h = Math.max(Math.abs(nx - b.x), Math.abs(ny - b.y));
        open.push([ni, ng + h]);
      }
    }
    if (!from.has(goal)) return [];
    const path = [];
    let c = goal;
    while (c !== undefined) {
      path.push(c);
      c = from.get(c);
    }
    return path;
  }

  // -------------------------------------------------------------------------
  // Glory

  updateScores() {
    for (const p of this.players) {
      if (!p.alive) {
        p.score = 0;
        continue;
      }
      let s = 0;
      for (const c of this.citiesOf(p.id)) {
        s += SCORE.city + SCORE.size * c.size + c.glory;
        for (const b of c.buildings) s += BUILDINGS[b]?.score || 0;
        for (const w of c.wonders) s += WONDERS[w].score;
      }
      s += SCORE.tech * p.techs.length + SCORE.age * p.age + SCORE.kill * p.kills;
      let tiles = 0;
      for (let i = 0; i < this.owner.length; i++) if (this.owner[i] === p.id) tiles++;
      s += SCORE.tile * tiles;
      p.score = Math.round(s);
      p.tiles = tiles;
    }
  }

  // -------------------------------------------------------------------------
  // Saving

  toJSON() {
    return {
      version: SAVE_VERSION,
      opts: this.opts,
      turn: this.turn,
      current: this.current,
      nextId: this.nextId,
      over: this.over,
      rng: [this.rng.a, this.rng.b, this.rng.c, this.rng.d],
      players: this.players,
      cities: this.cities,
      units: this.units,
      wonders: this.wonders,
      chronicle: this.chronicle,
      owner: Array.from(this.owner),
      claim: Array.from(this.claim),
      imp: Array.from(this.imp),
      pending: Array.from(this.pending),
      road: Array.from(this.road),
    };
  }
}

export function loadGame(data) {
  const d = typeof data === 'string' ? JSON.parse(data) : data;
  if (!d || d.version !== SAVE_VERSION) throw new Error('This saved game is from another version.');
  const g = new Game({ ...d.opts, restore: true });
  g.turn = d.turn;
  g.current = d.current;
  g.nextId = d.nextId;
  g.over = d.over;
  [g.rng.a, g.rng.b, g.rng.c, g.rng.d] = d.rng;
  g.players = d.players;
  g.cities = d.cities;
  g.units = d.units;
  g.wonders = d.wonders;
  g.chronicle = d.chronicle || [];
  g.owner = Uint8Array.from(d.owner);
  g.claim = Int16Array.from(d.claim);
  g.imp = Uint8Array.from(d.imp);
  g.pending = Uint8Array.from(d.pending);
  g.road = Uint8Array.from(d.road);
  g.touch();
  g.updateScores();
  return g;
}

export { preview, canAttack, dist, AGES, UNIT_NAMES };
