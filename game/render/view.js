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
import { UNIT_CLASSES, IMP, NEUTRAL_COLOR } from '../../engine/game/defs.js';
import { unitSprite, shipBody } from './units.js';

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
    this.hidden = new Set(); // units drawn by an animation instead
    this.posOverride = new Map();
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
  lookAt(x, y, { force = false, ppt = null, dur = 450 } = {}) {
    const [sx, sy] = this.tileToScreen(x + 0.5, y + 0.5);
    const margin = Math.min(this.vw, this.vh) * 0.22;
    if (!force && sx > margin && sy > margin && sx < this.vw - margin && sy < this.vh - margin && !ppt) return;
    this.cam = { t0: performance.now(), dur, fx: this.cx, fy: this.cy, fp: this.ppt, tx: x + 0.5, ty: y + 0.5, tp: ppt ?? this.ppt };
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

  setSelection(sel, reach = null, targets = []) {
    this.sel = sel;
    this.reach = reach;
    this.targets = targets;
  }

  // -------------------------------------------------------------------------
  // Animations: moves, strikes, deaths, captures, floating numbers.

  busy() {
    return this.anims.length > 0;
  }

  /** Play a list of game events; resolves when the animations are done. */
  play(events, { fast = false } = {}) {
    const g = this.game;
    const speed = fast ? 0.45 : 1;
    let t = performance.now();
    const pending = [];
    for (const e of events) {
      if (e.t === 'move') {
        const u = g.unit(e.unit);
        const pts = [[e.from.x, e.from.y], ...e.path.map((i) => [i % this.W, (i / this.W) | 0])];
        const dur = Math.max(160, pts.length * 150) * speed;
        this.hidden.add(e.unit);
        const a = { kind: 'move', unit: e.unit, cls: u?.cls, age: u?.age, owner: u?.owner, pts, t0: t, dur, emb: e.embarked };
        this.anims.push(a);
        pending.push(a);
        t += dur * 0.85;
        const last = pts[pts.length - 1];
        this.lookAt(last[0], last[1]);
      } else if (e.t === 'attack') {
        const dur = 420 * speed;
        const a = { kind: 'attack', unit: e.unit, from: e.from, to: e.to, t0: t, dur, dmg: e.dmg, ret: e.ret };
        this.anims.push(a);
        pending.push(a);
        this.floaters.push({ x: e.to.x, y: e.to.y, text: `-${e.dmg}`, color: '#ffd27a', t0: t + dur * 0.45 });
        if (e.ret) this.floaters.push({ x: e.from.x, y: e.from.y, text: `-${e.ret}`, color: '#ff9a8a', t0: t + dur * 0.8 });
        t += dur;
        this.lookAt(e.to.x, e.to.y);
      } else if (e.t === 'die') {
        const dur = 500 * speed;
        const a = { kind: 'die', x: e.x, y: e.y, t0: t, dur, sprite: this.lastSprite.get(e.unit) };
        this.anims.push(a);
        pending.push(a);
      } else if (e.t === 'capture' || e.t === 'found') {
        const c = g.city(e.city);
        if (c) {
          this.floaters.push({ x: c.x, y: c.y - 0.4, text: e.t === 'found' ? 'Founded!' : 'Taken!', color: '#fff3c4', t0: t, big: true });
          this.ring(c.x, c.y, g.player(c.owner)?.color || '#fff', t);
          this.lookAt(c.x, c.y);
        }
      } else if (e.t === 'grow') {
        const c = g.city(e.city);
        if (c) this.floaters.push({ x: c.x, y: c.y - 0.4, text: `Size ${e.size}`, color: '#bff0a0', t0: t });
      } else if (e.t === 'spawn') {
        const u = g.unit(e.unit);
        if (u) this.ring(u.x, u.y, g.player(u.owner)?.color || '#fff', t);
      } else if (e.t === 'improving' || e.t === 'build' || e.t === 'wonder') {
        const x = e.i !== undefined ? e.i % this.W : g.city(e.city)?.x;
        const y = e.i !== undefined ? (e.i / this.W) | 0 : g.city(e.city)?.y;
        if (x !== undefined) this.ring(x, y, '#e8c46a', t);
      }
    }
    const end = Math.max(t, ...pending.map((a) => a.t0 + a.dur));
    return new Promise((res) => {
      const check = () => {
        if (performance.now() >= end) {
          for (const a of pending) {
            if (a.kind === 'move') this.hidden.delete(a.unit);
          }
          this.anims = this.anims.filter((a) => !pending.includes(a));
          res();
        } else setTimeout(check, 30);
      };
      setTimeout(check, 30);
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
    const game = this.game;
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
    this.drawBorders(g2, vx0, vy0, vx1, vy1);
    this.drawWork(g2, now, vx0, vy0, vx1, vy1);
    this.drawReach(g2, now);
    this.drawCities(g2, now, vx0, vy0, vx1, vy1);
    this.drawUnits(g2, now, vx0, vy0, vx1, vy1);
    this.drawTargets(g2, now);
    this.drawAnims(g2, now);
    void game;
  }

  /** Borders: thin lines in each people's colour along their land's edge, and a faint wash. */
  drawBorders(g2, vx0, vy0, vx1, vy1) {
    const game = this.game;
    const W = this.W;
    const x0 = Math.max(0, Math.floor(vx0));
    const y0 = Math.max(0, Math.floor(vy0));
    const x1 = Math.min(W - 1, Math.ceil(vx1));
    const y1 = Math.min(this.H - 1, Math.ceil(vy1));
    const ppt = this.ppt;
    const own = game.owner;
    // A light wash of colour over owned land.
    g2.globalAlpha = 0.12;
    for (let y = y0; y <= y1; y++) {
      let run = -1;
      let runOwner = 0;
      for (let x = x0; x <= x1 + 1; x++) {
        const o = x <= x1 ? own[y * W + x] : 0;
        if (o !== runOwner) {
          if (runOwner && run >= 0) {
            const [sx, sy] = this.tileToScreen(run, y);
            g2.fillStyle = game.player(runOwner).color;
            g2.fillRect(sx, sy, (x - run) * ppt + 0.5, ppt + 0.5);
          }
          run = x;
          runOwner = o;
        }
      }
    }
    g2.globalAlpha = 1;
    const ins = Math.min(2.5, ppt * 0.08) / ppt;
    const paths = new Map();
    const seg = (k, ax, ay, bx, by) => {
      if (!k) return;
      let p = paths.get(k);
      if (!p) paths.set(k, (p = []));
      p.push(ax, ay, bx, by);
    };
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const a = own[y * W + x];
        const r = x + 1 < W ? own[y * W + x + 1] : 0;
        const b = y + 1 < this.H ? own[(y + 1) * W + x] : 0;
        if (a !== r) {
          seg(a, x + 1 - ins, y, x + 1 - ins, y + 1);
          seg(r, x + 1 + ins, y, x + 1 + ins, y + 1);
        }
        if (a !== b) {
          seg(a, x, y + 1 - ins, x + 1, y + 1 - ins);
          seg(b, x, y + 1 + ins, x + 1, y + 1 + ins);
        }
        if (x === x0 && x > 0 && own[y * W + x - 1] !== a) seg(a, x + ins, y, x + ins, y + 1);
        if (y === y0 && y > 0 && own[(y - 1) * W + x] !== a) seg(a, x, y + ins, x + 1, y + ins);
      }
    }
    g2.lineWidth = Math.max(1.5, Math.min(3.5, ppt * 0.09));
    g2.lineCap = 'round';
    for (const [k, p] of paths) {
      g2.strokeStyle = game.player(k).color;
      g2.globalAlpha = 0.9;
      g2.beginPath();
      for (let i = 0; i < p.length; i += 4) {
        const [ax, ay] = this.tileToScreen(p[i], p[i + 1]);
        const [bx, by] = this.tileToScreen(p[i + 2], p[i + 3]);
        g2.moveTo(ax, ay);
        g2.lineTo(bx, by);
      }
      g2.stroke();
    }
    g2.globalAlpha = 1;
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
        } else if (imp === IMP.FISHING) {
          const owner = game.owner[i];
          const bob = Math.sin(now / 600 + i) * 0.04;
          const s = shipBody(0, owner ? game.player(owner).color : NEUTRAL_COLOR);
          const [sx, sy] = this.tileToScreen(x + 0.5, y + 0.7 + bob);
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

  drawUnits(g2, now, vx0, vy0, vx1, vy1) {
    const game = this.game;
    const ppt = this.ppt;
    const k = ppt / TILE;
    const me = game.me;
    this.lastSprite ||= new Map();
    const list = game.units.filter((u) => !this.hidden.has(u.id) && u.x >= vx0 - 1 && u.y >= vy0 - 1 && u.x <= vx1 + 1 && u.y <= vy1 + 2);
    list.sort((a, b) => a.y - b.y);
    for (const u of list) {
      const p = game.player(u.owner);
      const s = unitSprite(u.cls, u.age, p.color, Math.floor(now / 500 + u.id) % 2 && u.owner === me.id && u.mp > 0 ? 1 : 0, u.embarked);
      this.lastSprite.set(u.id, { s, owner: u.owner });
      const [sx, sy] = this.tileToScreen(u.x + 0.5, u.y + 0.86);
      const tired = u.owner === me.id && !me.ai && u.mp <= 0 && (u.acted || UNIT_CLASSES[u.cls].settler || true);
      // A soft disc under each unit in its people's colour.
      g2.fillStyle = p.color;
      g2.globalAlpha = 0.35;
      g2.beginPath();
      g2.ellipse(sx, sy - 1, ppt * 0.36, ppt * 0.14, 0, 0, Math.PI * 2);
      g2.fill();
      g2.globalAlpha = tired ? 0.72 : 1;
      drawSprite(g2, s, sx, sy, k, u.owner !== me.id && sx > this.vw * 0);
      g2.globalAlpha = 1;
      // Health bar and veteran star.
      if (ppt >= 18) {
        const bw = ppt * 0.6;
        const bx = sx - bw / 2;
        const by = sy - ppt * 0.98;
        g2.fillStyle = 'rgba(30,20,24,0.8)';
        g2.fillRect(bx - 1, by - 1, bw + 2, 5);
        g2.fillStyle = u.hp / u.maxHp > 0.6 ? '#8cc06a' : u.hp / u.maxHp > 0.3 ? '#e8c46a' : '#d8604c';
        g2.fillRect(bx, by, bw * (u.hp / u.maxHp), 3);
        if (u.vet) {
          g2.fillStyle = '#ffe08a';
          g2.font = `${Math.round(ppt * 0.28)}px serif`;
          g2.fillText('★', bx + bw + 2, by + 4);
        }
      }
      if (this.sel?.unit === u) {
        g2.strokeStyle = '#fff3c4';
        g2.lineWidth = 2;
        g2.beginPath();
        g2.ellipse(sx, sy - 1, ppt * 0.42, ppt * 0.18, 0, 0, Math.PI * 2);
        g2.stroke();
      }
    }
  }

  drawAnims(g2, now) {
    const ppt = this.ppt;
    const k = ppt / TILE;
    const game = this.game;
    for (const a of this.anims) {
      const f = Math.max(0, Math.min(1, (now - a.t0) / a.dur));
      if (now < a.t0 && a.kind !== 'move') continue;
      if (a.kind === 'move') {
        const pts = a.pts;
        const pos = f * (pts.length - 1);
        const i0 = Math.min(pts.length - 2, Math.floor(pos));
        const t = pos - i0;
        const p0 = pts[Math.max(0, i0)];
        const p1 = pts[Math.min(pts.length - 1, i0 + 1)];
        const x = p0[0] + (p1[0] - p0[0]) * t;
        const y = p0[1] + (p1[1] - p0[1]) * t;
        const owner = game.player(a.owner);
        if (!owner) continue;
        const ti = Math.round(y) * this.W + Math.round(x);
        const water = game.terrain[ti] <= 2 && !game.cityAt(ti) && a.cls !== 'ship';
        const s = unitSprite(a.cls, a.age, owner.color, Math.floor(now / 140) % 2, water || (a.emb && f >= 1));
        const [sx, sy] = this.tileToScreen(x + 0.5, y + 0.86 - Math.abs(Math.sin(f * Math.PI * (pts.length - 1))) * 0.05);
        drawSprite(g2, s, sx, sy, k, p1[0] < p0[0]);
      } else if (a.kind === 'attack') {
        // A flash at the target and sparks.
        const [sx, sy] = this.tileToScreen(a.to.x + 0.5, a.to.y + 0.5);
        const r = ppt * (0.2 + f * 0.5);
        g2.globalAlpha = 1 - f;
        g2.fillStyle = '#fff1c0';
        g2.beginPath();
        g2.arc(sx, sy, r, 0, Math.PI * 2);
        g2.fill();
        g2.globalAlpha = 1;
        g2.strokeStyle = '#ffb050';
        g2.lineWidth = 2;
        for (let s = 0; s < 6; s++) {
          const ang = s * 1.05 + a.t0;
          g2.beginPath();
          g2.moveTo(sx + Math.cos(ang) * r * 0.6, sy + Math.sin(ang) * r * 0.6);
          g2.lineTo(sx + Math.cos(ang) * r * 1.2, sy + Math.sin(ang) * r * 1.2);
          g2.stroke();
        }
      } else if (a.kind === 'die' && a.sprite) {
        const owner = game.player(a.sprite.owner);
        void owner;
        const [sx, sy] = this.tileToScreen(a.x + 0.5, a.y + 0.86);
        g2.globalAlpha = 1 - f;
        drawSprite(g2, a.sprite.s, sx, sy + f * ppt * 0.2, k, false);
        g2.globalAlpha = 1;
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
    this.anims = this.anims.filter((a) => a.kind === 'move' || a.kind === 'attack' || a.kind === 'die' ? true : now - a.t0 < a.dur);
    // Floating words and numbers.
    this.floaters = this.floaters.filter((fl) => now - fl.t0 < 1400);
    for (const fl of this.floaters) {
      if (now < fl.t0) continue;
      const f = (now - fl.t0) / 1400;
      const [sx, sy] = this.tileToScreen(fl.x + 0.5, fl.y + 0.2 - f * 0.8);
      const img = this.text(fl.text, fl.big ? 15 : 13, fl.color);
      g2.globalAlpha = f < 0.75 ? 1 : 1 - (f - 0.75) / 0.25;
      g2.drawImage(img, Math.round(sx - img.width / 4), Math.round(sy - img.height / 4), img.width / 2, img.height / 2);
      g2.globalAlpha = 1;
    }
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
