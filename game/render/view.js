// The battle map: painted chunk pictures (terrain, towns, fields, trees),
// borders in each people's colour, city banners, units, and everything a
// turn needs on top: where a unit can go, whom it can strike and what the
// blow would do, workers at their work, and the animations of moves,
// battles and captures.

import { PaintPool } from '../../client/render/paint-pool.js';
import { buildTerrainOverview } from '../../client/render/overview.js';
import { makeCanvas } from '../../client/render/pix.js';
import { CHUNK } from '../../client/render/ground.js';
import { workerSprite } from '../../client/render/people.js';
import { CHUNK_CELLS } from '../../engine/civ/town.js';
import { UNIT_CLASSES, IMP, NEUTRAL_COLOR, isWater } from '../../engine/game/defs.js';
import { unitSprite } from './units.js';

const TILE = 16;

export class View {
  constructor(canvas, game, towns) {
    this.canvas = canvas;
    this.g2 = canvas.getContext('2d', { alpha: false });
    this.game = game;
    this.towns = towns;
    this.W = game.W;
    this.H = game.H;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cx = game.W / 2;
    this.cy = game.H / 2;
    this.ppt = 32;
    this.pics = new Map();
    this.ver = new Uint32Array(towns.chunksX * towns.chunksY);
    this.pool = new PaintPool(game.world, (r) => this.onPic(r), { url: new URL('../../civ/render/paint-worker.js', import.meta.url) });
    this.overview = buildTerrainOverview(game.world);
    this.labels = new Map();
    this.anims = [];
    this.floaters = [];
    this.hpHold = new Map(); // unit id -> { hp, until }: health shown until the blow lands
    this.sprites = new Map(); // unit id -> how it was last drawn (for the fallen)
    this.viewer = 0; // the player at the screen
    this.hints = []; // tiles that can be put to work, with a city chosen
    this.sel = null; // { unit } or { city }
    this.reach = null;
    this.targets = [];
    this.hover = -1;
    this.lastInput = 0;
    this.resize();
  }

  setGame(game) {
    this.game = game;
  }

  destroy() {
    this.pool.destroy();
    for (const p of this.pics.values()) for (const k of ['full', 'half', 'low']) p[k]?.close?.();
  }

  // -------------------------------------------------------------------------
  // Camera

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.vw = Math.max(1, r.width);
    this.vh = Math.max(1, r.height);
    this.canvas.width = Math.round(this.vw * this.dpr);
    this.canvas.height = Math.round(this.vh * this.dpr);
  }

  minPpt() {
    return Math.max(6, Math.min(this.vw / (this.W + 2), this.vh / (this.H + 2)));
  }

  screenToTile(sx, sy) {
    return [this.cx + (sx - this.vw / 2) / this.ppt, this.cy + (sy - this.vh / 2) / this.ppt];
  }

  tileToScreen(tx, ty) {
    return [(tx - this.cx) * this.ppt + this.vw / 2, (ty - this.cy) * this.ppt + this.vh / 2];
  }

  zoomAt(f, sx = this.vw / 2, sy = this.vh / 2) {
    const [tx, ty] = this.screenToTile(sx, sy);
    this.ppt = Math.max(this.minPpt(), Math.min(80, this.ppt * f));
    this.cx = tx - (sx - this.vw / 2) / this.ppt;
    this.cy = ty - (sy - this.vh / 2) / this.ppt;
    this.cam = null;
    this.clamp();
  }

  pan(dx, dy) {
    this.cx -= dx / this.ppt;
    this.cy -= dy / this.ppt;
    this.cam = null;
    this.clamp();
  }

  clamp() {
    this.cx = Math.max(0, Math.min(this.W, this.cx));
    this.cy = Math.max(0, Math.min(this.H, this.cy));
  }

  /** Glide the camera to a tile (only if it is off-centre enough, unless forced). */
  lookAt(x, y, { force = false, ppt = null, dur = 450, dy = 0 } = {}) {
    const [sx, sy] = this.tileToScreen(x + 0.5, y + 0.5);
    const margin = Math.min(this.vw, this.vh) * 0.22;
    if (!force && sx > margin && sy > margin && sx < this.vw - margin && sy < this.vh - margin && !ppt) return;
    this.cam = { t0: performance.now(), dur, fx: this.cx, fy: this.cy, fp: this.ppt, tx: x + 0.5, ty: y + 0.5 + dy / (ppt ?? this.ppt), tp: ppt ?? this.ppt };
  }

  stepCam(now) {
    const a = this.cam;
    if (!a) return;
    const k = Math.min(1, (now - a.t0) / a.dur);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    this.cx = a.fx + (a.tx - a.fx) * e;
    this.cy = a.fy + (a.ty - a.fy) * e;
    this.ppt = Math.exp(Math.log(a.fp) + (Math.log(a.tp) - Math.log(a.fp)) * e);
    if (k >= 1) this.cam = null;
  }

  // -------------------------------------------------------------------------
  // Chunk pictures

  onPic(r) {
    let p = this.pics.get(r.key);
    if (!p) this.pics.set(r.key, (p = { full: null, half: null, low: null, v: -1 }));
    for (const k of ['bmp', 'half', 'low']) {
      const slot = k === 'bmp' ? 'full' : k;
      if (r[k]) {
        p[slot]?.close?.();
        p[slot] = r[k];
      }
    }
    p.v = Math.max(p.v, r.ver);
  }

  /** Chunks whose town picture changed: paint them again. */
  invalidate() {
    for (const k of this.towns.dirty) this.ver[k]++;
    this.towns.dirty.clear();
  }

  jobFor(k) {
    const t = this.towns;
    const kx = k % t.chunksX;
    const ky = (k / t.chunksX) | 0;
    const cells = [];
    const blds = [];
    const colors = {};
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = kx + dx;
        const y = ky + dy;
        if (x < 0 || y < 0 || x >= t.chunksX || y >= t.chunksY) continue;
        const d = t.chunkData(y * t.chunksX + x);
        cells.push([d.k, { cell: d.cell, aux: d.aux, cleared: d.cleared }]);
        for (const b of d.blds) {
          const cx0 = kx * CHUNK_CELLS;
          const cy0 = ky * CHUNK_CELLS;
          if (b[2] + b[4] + 8 < cx0 || b[2] - 8 > cx0 + CHUNK_CELLS) continue;
          if (b[3] + b[5] + 6 < cy0 || b[3] - 24 > cy0 + CHUNK_CELLS) continue;
          blds.push(b);
          colors[b[10]] = b[10] ? this.game.player(b[10])?.color : NEUTRAL_COLOR;
        }
      }
    }
    return { t: 'chunk', kx, ky, cells, blds, colors, chunksX: t.chunksX };
  }

  // -------------------------------------------------------------------------
  // Selection overlays

  setSelection(sel, reach = null, targets = [], hints = []) {
    this.sel = sel;
    this.reach = reach;
    this.targets = targets;
    this.hints = hints;
  }

  // -------------------------------------------------------------------------
  // Animations: moves, strikes, deaths, captures, floating numbers.

  busy() {
    return this.anims.length > 0;
  }

  /**
   * Play a list of game events; resolves when the animations are done.
   * follow: glide the camera to where it happens.
   */
  play(events, { fast = false, follow = true } = {}) {
    const g = this.game;
    const speed = fast ? 0.6 : 1;
    const start = performance.now();
    let t = start;
    const mine = [];
    const add = (a) => {
      this.anims.push(a);
      mine.push(a);
      return a;
    };
    const look = (x, y) => {
      if (follow) this.lookAt(x, y);
    };
    for (const e of events) {
      if (e.t === 'move') {
        const u = g.unit(e.unit);
        const was = this.sprites.get(e.unit);
        if (!u && !was) continue;
        const pts = [[e.from.x, e.from.y], ...e.path.map((i) => [i % this.W, (i / this.W) | 0])];
        const dur = Math.max(170, (pts.length - 1) * 170) * speed;
        const last = pts[pts.length - 1];
        add({ kind: 'move', unit: e.unit, cls: (u || was).cls, age: (u || was).age, owner: (u || was).owner, pts, t0: t, dur, flip: last[0] < pts[0][0] });
        t += dur;
        look(last[0], last[1]);
      } else if (e.t === 'attack') {
        const a = g.unit(e.unit) || this.sprites.get(e.unit);
        if (!a) continue;
        const far = Math.max(Math.abs(e.to.x - e.from.x), Math.abs(e.to.y - e.from.y)) > 1 || UNIT_CLASSES[a.cls].range > 1;
        const dur = (far ? 520 : 420) * speed;
        const hit = t + dur * (far ? 0.6 : 0.5);
        add({ kind: 'attack', unit: e.unit, cls: a.cls, age: a.age, owner: a.owner, from: e.from, to: e.to, t0: t, dur, hit, far, flip: e.to.x < e.from.x });
        this.floaters.push({ x: e.to.x, y: e.to.y, text: `−${e.dmg}`, color: '#ffd27a', t0: hit });
        const b = g.unit(e.target);
        if (b) this.hpHold.set(b.id, { hp: b.hp + e.dmg, until: hit });
        if (e.ret) {
          const back = hit + 200 * speed;
          this.floaters.push({ x: e.from.x, y: e.from.y, text: `−${e.ret}`, color: '#ff9a8a', t0: back });
          add({ kind: 'spark', x: e.from.x, y: e.from.y, t0: back, dur: 260 * speed });
          const au = g.unit(e.unit);
          if (au) this.hpHold.set(au.id, { hp: au.hp + e.ret, until: back });
          t = back + 120 * speed;
        } else t += dur;
        look(e.to.x, e.to.y);
      } else if (e.t === 'die') {
        const was = this.sprites.get(e.unit);
        const owner = e.hit ?? was?.owner;
        if (!owner) continue;
        // It stands until the blow lands, then falls.
        add({ kind: 'die', unit: e.unit, cls: e.cls ?? was.cls, age: e.age ?? was.age, owner, x: e.x, y: e.y, show: start, t0: t - 140 * speed, dur: 520 * speed, flip: !!was?.flip });
      } else if (e.t === 'capture' || e.t === 'found') {
        const c = g.city(e.city);
        if (!c) continue;
        this.floaters.push({ x: c.x, y: c.y - 0.4, text: e.t === 'found' ? 'Founded!' : 'Taken!', color: '#fff3c4', t0: t, big: true });
        this.ring(c.x, c.y, g.player(c.owner)?.color || '#fff', t);
        look(c.x, c.y);
      } else if (e.t === 'grow') {
        const c = g.city(e.city);
        if (c) {
          this.floaters.push({ x: c.x, y: c.y - 0.4, text: `Size ${e.size}`, color: '#c8f2a8', t0: t });
          this.ring(c.x, c.y, '#c8f2a8', t);
        }
      } else if (e.t === 'spawn') {
        const u = g.unit(e.unit);
        if (u) this.ring(u.x, u.y, g.player(u.owner)?.color || '#fff', t);
      } else if (e.t === 'pillage') {
        this.floaters.push({ x: e.i % this.W, y: (e.i / this.W) | 0, text: 'Pillaged', color: '#ff9a8a', t0: t });
        look(e.i % this.W, (e.i / this.W) | 0);
      } else if (e.t === 'improving') this.ring(e.i % this.W, (e.i / this.W) | 0, '#e8c46a', t);
      else if (e.t === 'build' || e.t === 'wonder') {
        const c = g.city(e.city);
        if (c) this.ring(c.x, c.y, '#e8c46a', t);
      } else if (e.t === 'heal') {
        const u = g.unit(e.unit);
        if (u && u.owner === this.viewer) this.floaters.push({ x: u.x, y: u.y, text: '♥', color: '#c8f2a8', t0: t });
      }
    }
    const end = Math.max(t, ...mine.map((a) => a.t0 + a.dur));
    return new Promise((res) => {
      const check = () => {
        const left = end - performance.now();
        if (left > 0) {
          setTimeout(check, Math.min(60, left));
          return;
        }
        this.anims = this.anims.filter((a) => !mine.includes(a));
        res();
      };
      check();
    });
  }

  ring(x, y, color, t0 = performance.now()) {
    this.anims.push({ kind: 'ring', x, y, color, t0, dur: 700 });
  }

  // -------------------------------------------------------------------------
  // Drawing

  frame(now) {
    const g2 = this.g2;
    const dpr = this.dpr;
    this.stepCam(now);
    g2.setTransform(1, 0, 0, 1, 0, 0);
    g2.fillStyle = '#2c5a72';
    g2.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2.imageSmoothingEnabled = false;
    const ppt = this.ppt;
    const [vx0, vy0] = this.screenToTile(0, 0);
    const [vx1, vy1] = this.screenToTile(this.vw, this.vh);
    const [ox, oy] = this.tileToScreen(0, 0);
    g2.drawImage(this.overview, ox, oy, this.W * ppt, this.H * ppt);
    // Terrain and towns.
    this.pool.begin();
    const d = ppt * dpr;
    const level = d >= 11 ? 'full' : d >= 5.5 ? 'half' : 'low';
    const t = this.towns;
    const kx0 = Math.max(0, Math.floor(vx0 / CHUNK));
    const ky0 = Math.max(0, Math.floor(vy0 / CHUNK));
    const kx1 = Math.min(t.chunksX - 1, Math.floor(vx1 / CHUNK));
    const ky1 = Math.min(t.chunksY - 1, Math.floor(vy1 / CHUNK));
    for (let ky = 0; ky < t.chunksY; ky++) {
      for (let kx = 0; kx < t.chunksX; kx++) {
        const k = ky * t.chunksX + kx;
        const p = this.pics.get(k);
        const visible = kx >= kx0 && kx <= kx1 && ky >= ky0 && ky <= ky1;
        const need = !p || p.v < this.ver[k] || (level === 'full' && !p.full && visible);
        if (need) {
          const prio = (visible ? 0 : 100) + Math.hypot(kx * CHUNK + CHUNK / 2 - this.cx, ky * CHUNK + CHUNK / 2 - this.cy);
          const ver = this.ver[k];
          this.pool.want(k, prio, () => ({ msg: { ...this.jobFor(k), full: true, half: true, ver } }));
        }
        if (!visible || !p) continue;
        const img = level === 'full' ? p.full || p.half || p.low : level === 'half' ? p.half || p.full || p.low : p.low || p.half;
        if (!img) continue;
        const [sx, sy] = this.tileToScreen(kx * CHUNK, ky * CHUNK);
        const size = CHUNK * ppt;
        g2.imageSmoothingEnabled = d < 8;
        g2.drawImage(img, Math.floor(sx), Math.floor(sy), Math.ceil(size + (sx - Math.floor(sx))), Math.ceil(size + (sy - Math.floor(sy))));
        g2.imageSmoothingEnabled = false;
      }
    }
    this.pool.pump();
    this.drawBorders(g2);
    if (ppt >= 12) this.drawWork(g2, now, vx0, vy0, vx1, vy1);
    this.drawHints(g2, now);
    this.drawReach(g2, now);
    this.drawUnits(g2, now, vx0, vy0, vx1, vy1);
    this.drawCities(g2, now, vx0, vy0, vx1, vy1);
    this.drawTargets(g2, now);
    this.drawAnims(g2, now);
  }

  /**
   * Borders: a line in each people's colour just inside the edge of its
   * land, and a faint wash over it. Built once as paths in tile units and
   * drawn scaled, so panning costs nothing.
   */
  buildBorders() {
    const own = this.game.owner;
    const { W, H } = this;
    let h = 2166136261;
    for (let i = 0; i < own.length; i++) h = Math.imul(h ^ own[i], 16777619);
    if (h === this.borderKey) return;
    this.borderKey = h;
    const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : own[y * W + x]);
    this.borders = new Map();
    const of = (k) => {
      let b = this.borders.get(k);
      if (!b) this.borders.set(k, (b = { line: new Path2D(), wash: new Path2D() }));
      return b;
    };
    const e = 0.055;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const k = own[y * W + x];
        if (!k) continue;
        const b = of(k);
        let x2 = x;
        if (at(x - 1, y) !== k) {
          while (at(x2 + 1, y) === k) x2++;
          b.wash.rect(x, y, x2 - x + 1, 1);
        }
        const n = at(x, y - 1) !== k;
        const s2 = at(x, y + 1) !== k;
        const w = at(x - 1, y) !== k;
        const r = at(x + 1, y) !== k;
        const xa = x + (w ? e : 0);
        const xb = x + 1 - (r ? e : 0);
        const ya = y + (n ? e : 0);
        const yb = y + 1 - (s2 ? e : 0);
        if (n) {
          b.line.moveTo(xa, y + e);
          b.line.lineTo(xb, y + e);
        }
        if (s2) {
          b.line.moveTo(xa, y + 1 - e);
          b.line.lineTo(xb, y + 1 - e);
        }
        if (w) {
          b.line.moveTo(x + e, ya);
          b.line.lineTo(x + e, yb);
        }
        if (r) {
          b.line.moveTo(x + 1 - e, ya);
          b.line.lineTo(x + 1 - e, yb);
        }
      }
    }
  }

  drawBorders(g2) {
    if (this.borderVer !== this.game._ver) {
      this.borderVer = this.game._ver;
      this.buildBorders();
    }
    const ppt = this.ppt;
    const [ox, oy] = this.tileToScreen(0, 0);
    g2.save();
    g2.translate(ox, oy);
    g2.scale(ppt, ppt);
    g2.lineCap = 'round';
    for (const [k, b] of this.borders) {
      const color = this.game.player(k).color;
      g2.globalAlpha = 0.1;
      g2.fillStyle = color;
      g2.fill(b.wash);
      g2.globalAlpha = 0.5;
      g2.strokeStyle = '#1b1418';
      g2.lineWidth = Math.max(0.12, 3 / ppt);
      g2.stroke(b.line);
      g2.globalAlpha = 1;
      g2.strokeStyle = color;
      g2.lineWidth = Math.max(0.075, 1.8 / ppt);
      g2.stroke(b.line);
    }
    g2.restore();
  }

  /** Villagers at work on improvements being made, boats on fishing grounds. */
  drawWork(g2, now, vx0, vy0, vx1, vy1) {
    const game = this.game;
    const k = this.ppt / TILE;
    for (let y = Math.max(0, Math.floor(vy0)); y <= Math.min(this.H - 1, Math.ceil(vy1)); y++) {
      for (let x = Math.max(0, Math.floor(vx0)); x <= Math.min(this.W - 1, Math.ceil(vx1)); x++) {
        const i = y * this.W + x;
        const p = game.pending[i];
        const imp = game.imp[i];
        if (p) {
          const job = p === IMP.LUMBER ? 'chop' : p === IMP.MINE ? 'mine' : p === IMP.FISHING ? 'fish' : 'farm';
          for (let w = 0; w < 2; w++) {
            const frame = Math.floor(now / 180 + w * 2) % 4;
            const s = workerSprite(job, frame, (i + w) % 6);
            const [sx, sy] = this.tileToScreen(x + 0.3 + w * 0.45, y + 0.75);
            drawSprite(g2, s, sx, sy, k * 0.55, w === 1);
          }
        } else if (imp === IMP.FISHING && (x * 7 + y * 5) % 3 !== 0) {
          // Boats drift a little; not every ground has one out.
          const owner = game.owner[i];
          const bob = Math.sin(now / 600 + i) * 0.04;
          const s = unitSprite('ship', 0, owner ? game.player(owner).color : NEUTRAL_COLOR);
          const [sx, sy] = this.tileToScreen(x + 0.5 + Math.sin(now / 5000 + i * 2.1) * 0.22, y + 0.62 + ((i * 13) % 5) * 0.05 + bob);
          drawSprite(g2, s, sx, sy, k * 0.55, (i & 1) === 1);
        }
      }
    }
  }

  drawReach(g2, now) {
    if (!this.reach) return;
    const ppt = this.ppt;
    const pulse = 0.18 + Math.sin(now / 300) * 0.04;
    for (const [i, r] of this.reach) {
      if (!r.end) continue;
      const x = i % this.W;
      const y = (i / this.W) | 0;
      const [sx, sy] = this.tileToScreen(x, y);
      g2.fillStyle = `rgba(255,246,214,${pulse})`;
      g2.fillRect(sx + 1, sy + 1, ppt - 2, ppt - 2);
      g2.strokeStyle = 'rgba(255,246,214,0.55)';
      g2.lineWidth = 1;
      g2.strokeRect(sx + 1.5, sy + 1.5, ppt - 3, ppt - 3);
    }
    if (this.hover >= 0 && this.reach.has(this.hover)) {
      // The route to the tile under the pointer.
      const path = [];
      let c = this.hover;
      while (c !== undefined && c !== -1 && this.reach.has(c)) {
        path.push(c);
        c = this.reach.get(c).from;
      }
      const u = this.sel?.unit;
      if (u) path.push(u.y * this.W + u.x);
      g2.strokeStyle = 'rgba(255,236,170,0.9)';
      g2.lineWidth = Math.max(2, ppt * 0.08);
      g2.setLineDash([ppt * 0.15, ppt * 0.12]);
      g2.beginPath();
      path.reverse().forEach((i, k) => {
        const [sx, sy] = this.tileToScreen((i % this.W) + 0.5, ((i / this.W) | 0) + 0.5);
        if (k) g2.lineTo(sx, sy);
        else g2.moveTo(sx, sy);
      });
      g2.stroke();
      g2.setLineDash([]);
    }
  }

  drawTargets(g2, now) {
    const ppt = this.ppt;
    for (const tg of this.targets) {
      const [sx, sy] = this.tileToScreen(tg.x, tg.y);
      const inset = ppt * 0.06 + Math.sin(now / 200) * ppt * 0.03;
      const len = ppt * 0.28;
      g2.strokeStyle = '#ff6a4a';
      g2.lineWidth = Math.max(2, ppt * 0.07);
      g2.beginPath();
      for (const [cx, cy, dx, dy] of [[sx + inset, sy + inset, 1, 1], [sx + ppt - inset, sy + inset, -1, 1], [sx + inset, sy + ppt - inset, 1, -1], [sx + ppt - inset, sy + ppt - inset, -1, -1]]) {
        g2.moveTo(cx + dx * len, cy);
        g2.lineTo(cx, cy);
        g2.lineTo(cx, cy + dy * len);
      }
      g2.stroke();
      if (tg.preview && ppt >= 18) {
        const txt = `−${tg.preview.dmg}${tg.preview.kills ? ' ✝' : ''}   ${tg.preview.ret ? `↩ −${tg.preview.ret}` : ''}`.trim();
        const tag = this.tag(txt, tg.preview.kills ? '#ffd27a' : '#fbe9d0', tg.preview.dies ? '#d8604c' : '#2b1d26');
        g2.drawImage(tag, Math.round(sx + ppt / 2 - tag.width / 4), Math.round(sy - tag.height / 2 - 2), tag.width / 2, tag.height / 2);
      }
    }
  }

  drawCities(g2, now, vx0, vy0, vx1, vy1) {
    const game = this.game;
    const ppt = this.ppt;
    for (const c of game.cities) {
      if (!c.alive || c.x < vx0 - 3 || c.y < vy0 - 2 || c.x > vx1 + 3 || c.y > vy1 + 3) continue;
      const color = c.owner ? game.player(c.owner).color : NEUTRAL_COLOR;
      const [sx, sy] = this.tileToScreen(c.x + 0.5, c.y + 1);
      const name = c.village ? `${c.name || 'Village'}` : c.name;
      const banner = this.banner(name, c.village ? 0 : c.size, color, c.capital, c.village);
      const w = banner.width / 2;
      const h = banner.height / 2;
      g2.drawImage(banner, Math.round(sx - w / 2), Math.round(sy + Math.max(1, ppt * 0.05)), w, h);
      if (this.sel?.city === c) {
        g2.strokeStyle = '#fff3c4';
        g2.lineWidth = 2;
        const [x0, y0] = this.tileToScreen(c.x, c.y);
        g2.strokeRect(x0 + 1, y0 + 1, ppt - 2, ppt - 2);
      }
    }
  }

  /** Tiles that could be put to work: a coin and its price. */
  drawHints(g2, now) {
    if (!this.hints.length) return;
    const ppt = this.ppt;
    const k = 1 + Math.sin(now / 350) * 0.05;
    for (const h of this.hints) {
      const [sx, sy] = this.tileToScreen(h.x + 0.5, h.y + 0.5);
      if (sx < -ppt || sy < -ppt || sx > this.vw + ppt || sy > this.vh + ppt) continue;
      const img = this.price(h.cost, h.can, h.green);
      const w = (img.width / 2) * k;
      const hh = (img.height / 2) * k;
      g2.drawImage(img, sx - w / 2, sy - hh / 2, w, hh);
    }
  }

  /** The running animation that shows a unit now (its latest begun, or the first to come). */
  animOf(now) {
    const by = new Map();
    for (const a of this.anims) {
      if (a.kind !== 'move' && a.kind !== 'attack') continue;
      const b = by.get(a.unit);
      if (!b || (a.t0 <= now && a.t0 >= b.t0)) by.set(a.unit, a);
    }
    return by;
  }

  drawUnits(g2, now, vx0, vy0, vx1, vy1) {
    const game = this.game;
    const ppt = this.ppt;
    const anims = this.animOf(now);
    const list = [];
    for (const u of game.units) {
      const a = anims.get(u.id);
      if (a) continue;
      if (u.x < vx0 - 1 || u.y < vy0 - 1 || u.x > vx1 + 1 || u.y > vy1 + 2) continue;
      list.push({ u, x: u.x, y: u.y, emb: u.embarked, walk: 0 });
    }
    // Units on the move or striking.
    for (const a of anims.values()) {
      const u = game.unit(a.unit) || a;
      const f = Math.max(0, Math.min(1, (now - a.t0) / a.dur));
      let { x, y } = { x: 0, y: 0 };
      if (a.kind === 'move') {
        const pos = f * (a.pts.length - 1);
        const k = Math.min(a.pts.length - 2, Math.floor(pos));
        const t = pos - k;
        const p0 = a.pts[Math.max(0, k)];
        const p1 = a.pts[k + 1];
        x = p0[0] + (p1[0] - p0[0]) * t;
        y = p0[1] + (p1[1] - p0[1]) * t;
        if (p1[0] !== p0[0]) a.flip = p1[0] < p0[0];
      } else {
        // A lunge towards the enemy, or a recoil after a shot.
        const push = a.far ? -0.08 * Math.max(0, 1 - Math.abs(f - 0.15) / 0.15) : 0.55 * Math.sin(Math.min(1, f * 1.15) * Math.PI);
        x = a.from.x + (a.to.x - a.from.x) * push;
        y = a.from.y + (a.to.y - a.from.y) * push;
      }
      const ti = Math.round(y) * this.W + Math.round(x);
      list.push({ u, x, y, emb: isWater(game.terrain[ti]) && !game.cityAt(ti), walk: a.kind === 'move' && f > 0 && f < 1 ? 1 : 0, flip: a.flip });
    }
    // The fallen stand until struck down.
    for (const a of this.anims) if (a.kind === 'die' && now < a.t0) list.push({ u: a, x: a.x, y: a.y, emb: isWater(game.terrain[a.y * this.W + a.x]) && !game.cityAt(a.y * this.W + a.x), flip: a.flip, dying: true });
    list.sort((a, b) => a.y - b.y);
    for (const d of list) this.drawUnit(g2, d, now, ppt);
  }

  drawUnit(g2, d, now, ppt) {
    const { u } = d;
    const game = this.game;
    const p = game.player(u.owner);
    if (!p) return;
    const id = u.unit ?? u.id;
    const was = this.sprites.get(id);
    const flip = d.flip ?? was?.flip ?? false;
    this.sprites.set(id, { cls: u.cls, age: u.age, owner: u.owner, flip });
    const mine = u.owner === this.viewer;
    const ready = mine && game.me.id === this.viewer && (u.mp > 0 || !u.acted) && !u.guard && u.hp !== undefined;
    const frame = d.walk ? Math.floor(now / 130) % 2 : 0;
    const s = unitSprite(u.cls, u.age, p.color, frame, d.emb && !UNIT_CLASSES[u.cls].naval);
    const bob = d.walk ? 0 : ready ? Math.max(0, Math.sin(now / 260 + id)) * 0.05 : 0;
    // In a town the garrison stands to one side, so the hall stays in sight.
    const post = !d.walk && !d.dying && Number.isInteger(d.x) && Number.isInteger(d.y) && game.cityAt(d.y * this.W + d.x) ? -0.34 : 0;
    const [sx, sy] = this.tileToScreen(d.x + 0.5 + post, d.y + 0.88);
    const selected = this.sel?.unit === u;
    // A disc in its people's colour; bright when it can still act.
    g2.fillStyle = p.color;
    g2.globalAlpha = ready ? 0.75 : 0.4;
    g2.beginPath();
    g2.ellipse(sx, sy - ppt * 0.03, ppt * 0.38, ppt * 0.15, 0, 0, Math.PI * 2);
    g2.fill();
    g2.globalAlpha = 1;
    if (ready || selected) {
      g2.strokeStyle = selected ? '#fff3c4' : 'rgba(255,243,196,0.75)';
      g2.lineWidth = selected ? 2.5 : 1.2;
      g2.stroke();
    }
    drawSprite(g2, s, sx, sy - bob * ppt, ppt / TILE, flip);
    if (ppt < 18 || u.hp === undefined) return;
    const hold = this.hpHold.get(id);
    const hp = hold && now < hold.until ? hold.hp : u.hp;
    if (hold && now >= hold.until) this.hpHold.delete(id);
    const top = sy - Math.min(s.ay, 17) * (ppt / TILE) - 5;
    if (hp < u.maxHp || selected) {
      const bw = ppt * 0.62;
      const bx = sx - bw / 2;
      g2.fillStyle = 'rgba(27,20,24,0.85)';
      g2.fillRect(bx - 1, top - 1, bw + 2, 5);
      const f = Math.max(0, hp / u.maxHp);
      g2.fillStyle = f > 0.6 ? '#94c870' : f > 0.3 ? '#e8c46a' : '#e06a54';
      g2.fillRect(bx, top, bw * f, 3);
    }
    if (u.vet) this.star(g2, sx + ppt * 0.3, sy - ppt * 0.1, Math.max(3, ppt * 0.1));
  }

  star(g2, x, y, r) {
    g2.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const q = k % 2 ? r * 0.45 : r;
      if (k) g2.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
      else g2.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    g2.closePath();
    g2.lineWidth = 2;
    g2.strokeStyle = '#2b1d26';
    g2.stroke();
    g2.fillStyle = '#ffe08a';
    g2.fill();
  }

  burst(g2, x, y, f, ppt) {
    const r = ppt * (0.16 + f * 0.42);
    g2.globalAlpha = 1 - f;
    g2.fillStyle = '#fff1c0';
    g2.beginPath();
    g2.arc(x, y, r * 0.8, 0, Math.PI * 2);
    g2.fill();
    g2.strokeStyle = '#ffb050';
    g2.lineWidth = Math.max(1.5, ppt * 0.05);
    g2.beginPath();
    for (let k = 0; k < 7; k++) {
      const a = k * 0.9 + 0.4;
      g2.moveTo(x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.7);
      g2.lineTo(x + Math.cos(a) * r * 1.35, y + Math.sin(a) * r * 1.35);
    }
    g2.stroke();
    g2.globalAlpha = 1;
  }

  drawAnims(g2, now) {
    const ppt = this.ppt;
    const game = this.game;
    for (const a of this.anims) {
      if (now < a.t0) continue;
      const f = Math.min(1, (now - a.t0) / a.dur);
      if (a.kind === 'attack') {
        const [tx, ty] = this.tileToScreen(a.to.x + 0.5, a.to.y + 0.55);
        if (a.far && now < a.hit) {
          // The shot on its way: arrows and stones arc, bullets fly flat.
          const [fx, fy] = this.tileToScreen(a.from.x + 0.5, a.from.y + 0.45);
          const k = (now - a.t0) / (a.hit - a.t0);
          const lob = a.cls === 'siege' || a.cls === 'ship' ? 0.9 : a.age < 5 ? 0.45 : 0.05;
          const n = a.cls === 'archer' || a.cls === 'infantry' ? 3 : 1;
          for (let q = 0; q < n; q++) {
            const kk = Math.max(0, Math.min(1, k * 1.15 - q * 0.07));
            if (kk <= 0 || kk >= 1) continue;
            const x = fx + (tx - fx) * kk + (q - 1) * (n > 1 ? ppt * 0.07 : 0);
            const y = fy + (ty - fy) * kk - Math.sin(kk * Math.PI) * lob * ppt;
            if (n > 1 && a.age < 5) {
              const dx = (tx - fx) / a.dur;
              const dy = (ty - fy) / a.dur - (Math.cos(kk * Math.PI) * lob * ppt * Math.PI) / a.dur;
              const m = Math.hypot(dx, dy) || 1;
              const len = ppt * 0.2;
              g2.strokeStyle = '#2b1d26';
              g2.lineWidth = Math.max(1.5, ppt * 0.045);
              g2.beginPath();
              g2.moveTo(x - (dx / m) * len, y - (dy / m) * len);
              g2.lineTo(x, y);
              g2.stroke();
            } else {
              g2.fillStyle = a.age < 5 ? '#5a4c46' : '#2b2024';
              g2.beginPath();
              g2.arc(x, y, Math.max(1.5, ppt * (n > 1 ? 0.04 : 0.09)), 0, Math.PI * 2);
              g2.fill();
            }
          }
          // Powder smoke at the muzzle.
          if (a.age >= 5 && k < 0.6) {
            g2.globalAlpha = 0.5 * (1 - k / 0.6);
            g2.fillStyle = '#e8e2d6';
            g2.beginPath();
            g2.arc(fx + Math.sign(tx - fx) * ppt * 0.25, fy, ppt * (0.12 + k * 0.25), 0, Math.PI * 2);
            g2.fill();
            g2.globalAlpha = 1;
          }
        }
        if (now >= a.hit) this.burst(g2, tx, ty, Math.min(1, (now - a.hit) / Math.max(120, a.t0 + a.dur - a.hit)), ppt);
      } else if (a.kind === 'spark') {
        const [x, y] = this.tileToScreen(a.x + 0.5, a.y + 0.55);
        this.burst(g2, x, y, f, ppt * 0.8);
      } else if (a.kind === 'die') {
        const owner = game.player(a.owner);
        const ti = a.y * this.W + a.x;
        const s = unitSprite(a.cls, a.age, owner.color, 0, isWater(game.terrain[ti]) && !UNIT_CLASSES[a.cls].naval && !game.cityAt(ti));
        const [sx, sy] = this.tileToScreen(a.x + 0.5, a.y + 0.88);
        g2.save();
        g2.globalAlpha = 1 - f * f;
        g2.translate(sx, sy);
        g2.rotate((a.flip ? 1 : -1) * Math.min(1, f * 1.6) * 1.35);
        drawSprite(g2, s, 0, 0, ppt / TILE, a.flip);
        g2.restore();
      } else if (a.kind === 'ring') {
        const [sx, sy] = this.tileToScreen(a.x + 0.5, a.y + 0.5);
        g2.strokeStyle = a.color;
        g2.globalAlpha = 1 - f;
        g2.lineWidth = 3;
        g2.beginPath();
        g2.arc(sx, sy, ppt * (0.3 + f * 0.9), 0, Math.PI * 2);
        g2.stroke();
        g2.globalAlpha = 1;
      }
    }
    this.anims = this.anims.filter((a) => a.kind !== 'ring' || now - a.t0 < a.dur);
    // Floating words and numbers.
    this.floaters = this.floaters.filter((fl) => now - fl.t0 < 1500);
    for (const fl of this.floaters) {
      if (now < fl.t0) continue;
      const f = (now - fl.t0) / 1500;
      const [sx, sy] = this.tileToScreen(fl.x + 0.5, fl.y + 0.1);
      const img = this.text(fl.text, fl.big ? 19 : 17, fl.color);
      g2.globalAlpha = f < 0.7 ? 1 : 1 - (f - 0.7) / 0.3;
      g2.drawImage(img, Math.round(sx - img.width / 4), Math.round(sy - img.height / 4 - (1 - Math.pow(1 - f, 3)) * 26), img.width / 2, img.height / 2);
      g2.globalAlpha = 1;
    }
  }

  /** A coin with a price, for tiles that can be worked. */
  price(cost, can, green = false) {
    const key = `p|${cost}|${can}|${green}`;
    let c = this.labels.get(key);
    if (c) return c;
    c = makeCanvas(56, 34);
    const g = c.getContext('2d');
    g.globalAlpha = can ? 1 : 0.6;
    g.fillStyle = can ? 'rgba(27,20,24,0.88)' : 'rgba(27,20,24,0.7)';
    round(g, 0, 0, 56, 34, 17);
    g.fill();
    // A leaf where the land feeds growth, a coin where it pays.
    g.fillStyle = !can ? '#9a8f7c' : green ? '#94c870' : '#e8c46a';
    g.beginPath();
    if (green) {
      g.moveTo(9, 26);
      g.quadraticCurveTo(7, 9, 26, 9);
      g.quadraticCurveTo(27, 26, 9, 26);
    } else g.arc(17, 17, 9, 0, Math.PI * 2);
    g.fill();
    g.font = "700 24px 'IM Fell English', Georgia, serif";
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fbf2dc';
    g.fillText(String(cost), 40, 18);
    this.labels.set(key, c);
    return c;
  }

  // -------------------------------------------------------------------------
  // Text pictures (cached, drawn at half size for crispness)

  text(text, size, color = '#fbf2dc') {
    const key = `t|${text}|${size}|${color}`;
    let c = this.labels.get(key);
    if (c) return c;
    if (this.labels.size > 2000) this.labels.clear();
    const s = Math.round(size * 2);
    const font = `700 ${s}px 'IM Fell English', Georgia, serif`;
    const probe = makeCanvas(4, 4).getContext('2d');
    probe.font = font;
    const w = Math.ceil(probe.measureText(text).width) + s;
    c = makeCanvas(w, Math.ceil(s * 1.45));
    const g = c.getContext('2d');
    g.font = font;
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(3, s * 0.24);
    g.strokeStyle = 'rgba(30,20,24,0.9)';
    g.strokeText(text, s / 2, c.height / 2);
    g.fillStyle = color;
    g.fillText(text, s / 2, c.height / 2);
    this.labels.set(key, c);
    return c;
  }

  tag(text, color, back = '#2b1d26') {
    const key = `g|${text}|${color}|${back}`;
    let c = this.labels.get(key);
    if (c) return c;
    const s = 22;
    const font = `700 ${s}px system-ui, sans-serif`;
    const probe = makeCanvas(4, 4).getContext('2d');
    probe.font = font;
    const w = Math.ceil(probe.measureText(text).width) + s;
    c = makeCanvas(w, Math.ceil(s * 1.5));
    const g = c.getContext('2d');
    g.fillStyle = back;
    g.globalAlpha = 0.88;
    round(g, 0, 0, w, c.height, s * 0.5);
    g.fill();
    g.globalAlpha = 1;
    g.font = font;
    g.fillStyle = color;
    g.textBaseline = 'middle';
    g.fillText(text, s / 2, c.height / 2 + 1);
    this.labels.set(key, c);
    return c;
  }

  /** A city's name plate: size badge in the owner's colour, then the name. */
  banner(name, size, color, capital, village) {
    const key = `b|${name}|${size}|${color}|${capital}|${village}`;
    let c = this.labels.get(key);
    if (c) return c;
    const s = 20;
    const font = `700 ${s}px 'IM Fell English', Georgia, serif`;
    const probe = makeCanvas(4, 4).getContext('2d');
    probe.font = font;
    const label = `${capital ? '★ ' : ''}${name}`;
    const tw = Math.ceil(probe.measureText(label).width);
    const badge = village ? 0 : s * 1.3;
    const w = tw + badge + s * 0.9;
    const h = Math.ceil(s * 1.45);
    c = makeCanvas(Math.ceil(w), h);
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(27,20,24,0.86)';
    round(g, 0, 0, w, h, h * 0.3);
    g.fill();
    if (!village) {
      g.fillStyle = color;
      round(g, 2, 2, badge - 2, h - 4, h * 0.25);
      g.fill();
      g.font = `800 ${s * 0.9}px system-ui, sans-serif`;
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(size), badge / 2 + 1, h / 2 + 1);
      g.textAlign = 'left';
    }
    g.font = font;
    g.fillStyle = village ? '#e8dcc0' : '#fbf2dc';
    g.textBaseline = 'middle';
    g.fillText(label, badge + s * 0.45, h / 2 + 1);
    this.labels.set(key, c);
    return c;
  }
}

function drawSprite(g, s, x, y, k, flip) {
  if (!s) return;
  const w = s.w * k;
  const h = s.h * k;
  if (flip) {
    g.save();
    g.translate(Math.round(x), 0);
    g.scale(-1, 1);
    g.drawImage(s.canvas, Math.round(-s.ax * k), Math.round(y - s.ay * k), w, h);
    g.restore();
  } else g.drawImage(s.canvas, Math.round(x - s.ax * k), Math.round(y - s.ay * k), w, h);
}

function round(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
