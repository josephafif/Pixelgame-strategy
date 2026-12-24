// The screen's panels and what a tap on the map means: choose a unit, see
// where it can go and whom it can strike, run a city, put land to work,
// buy knowledge, deal with other peoples.

import {
  AGES, UNIT_CLASSES, UNIT_NAMES, BUILDINGS, WONDERS, IMPROVEMENTS, IMP, TECHS, TECH, techsNeeded, TERRAIN, RESOURCES, REWARDS,
  VETERAN_KILLS, NEUTRAL_COLOR, growthNeeded, workers, upgradeCost, freeUnits, isWater, T,
} from '../../engine/game/defs.js';
import { canAttack, preview, attackOf, defenceOf, dist } from '../../engine/game/combat.js';
import { strength } from '../../engine/game/ai.js';
import { climateOf } from '../render/towns.js';
import { unitPic, buildingPic, wonderPic, cityPic, improvementPic } from './pics.js';
import { openModal, closeModal, howTo } from './dialogs.js';
import { play, soundOn, setSound } from './sound.js';
import { advice } from './advisor.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const coin = '<i class="coin"></i>';
const leaf = '<i class="leaf"></i>';
const n1 = (v) => (Math.round(v * 10) / 10).toString();

export class UI {
  constructor(app) {
    this.app = app;
    this.sel = null; // { unit: id } | { city: id } | { tile: i }
    this.tab = 'train';
    this.stop = new AbortController();
    const on = (id, fn) => $(id).addEventListener('click', fn, { signal: this.stop.signal });
    on('btn-end', () => this.app.finishTurn());
    on('btn-next', () => this.nextUnit());
    on('btn-tech', () => this.techs());
    on('btn-menu', () => this.menu());
    on('who', () => this.peoples());
    $('advice').addEventListener('click', (e) => {
      if (e.target.closest('[data-off]')) advice.stop();
      else if (this._advice?.at) {
        this.app.view.lookAt(this._advice.at.x, this._advice.at.y, { force: true });
        if (this._advice.sel) this.select(this._advice.sel);
      } else if (this._advice?.open) this.techs();
      this.advise();
    }, { signal: this.stop.signal });
    $('panel').addEventListener('click', (e) => this.panelClick(e), { signal: this.stop.signal });
    $('notes').innerHTML = '';
    $('banner').hidden = true;
  }

  destroy() {
    this.stop.abort();
  }

  get g() {
    return this.app.game;
  }

  /** The person at the screen: the current player if human, else the last one who was. */
  get viewer() {
    const g = this.g;
    if (this.app.online) return g.player(this.app.online.pid);
    if (!g.me.ai) this._viewer = g.me.id;
    return this._viewer ? g.player(this._viewer) : g.players.find((p) => !p.ai) || g.me;
  }

  get myTurn() {
    return !this.app.busy && this.app.myTurn();
  }

  // -------------------------------------------------------------------------
  // Refreshing

  refresh() {
    const g = this.g;
    const v = this.app.view;
    const p = this.viewer;
    v.viewer = p.id;
    this.choose();
    const inc = p.alive ? g.incomeOf(p.id) : 0;
    $('who').innerHTML = `<i class="dot" style="background:${p.color}"></i><span><b>${esc(p.name)}</b><span class="age">${AGES[p.age].name} · ${p.score} glory</span></span>`;
    $('purse').innerHTML = `${coin} ${p.coins} <small>+${inc}</small>`;
    const can = TECHS.filter((t) => g.canResearch(p.id, t.key) && g.techCost(p.id, t.key) <= p.coins).length;
    $('tech-hint').textContent = can ? `${can} to learn` : '';
    $('btn-tech').classList.toggle('lit', can > 0);
    const idle = this.idleUnits();
    $('btn-next').hidden = !idle.length || !this.myTurn;
    $('btn-end').disabled = !this.myTurn;
    $('btn-end').classList.toggle('ready', this.myTurn && !idle.length);
    $('turn-no').textContent = g.opts.turns ? `turn ${Math.min(g.turn, g.opts.turns)} of ${g.opts.turns}` : `turn ${g.turn}`;
    this.panel();
    this.advise();
  }

  /** The advisor's next word, in a new player's first turns. */
  advise() {
    const box = $('advice');
    const a = this.myTurn ? advice(this.g, this.sel) : null;
    box.hidden = !a;
    if (a && box.dataset.k !== a.key) {
      box.dataset.k = a.key;
      box.innerHTML = `<span>${a.text}</span><button class="x" data-off title="No more advice" aria-label="No more advice">✕</button>`;
    }
    this._advice = a;
  }

  /** Work out what the selection can do and hand it to the map. */
  choose() {
    const g = this.g;
    const v = this.app.view;
    const s = this.sel;
    if (s?.unit) {
      const u = g.unit(s.unit);
      if (!u) {
        this.sel = null;
        v.setSelection(null);
        return;
      }
      if (u.owner === g.me.id && this.myTurn) {
        const reach = u.mp > 0 ? g.movesOf(u) : new Map();
        const targets = [];
        for (const b of g.units) if (canAttack(g, u, b)) targets.push({ x: b.x, y: b.y, unit: b, preview: preview(g, u, b) });
        v.setSelection({ unit: u }, reach, targets);
      } else v.setSelection({ unit: u });
      return;
    }
    if (s?.city) {
      const c = g.city(s.city);
      if (!c?.alive) {
        this.sel = null;
        v.setSelection(null);
        return;
      }
      const hints = [];
      if (c.owner === g.me.id && this.myTurn) {
        // Only while the city has idle hands, and only the best few tiles.
        const tiles = g.tilesOf(c);
        const taken = tiles.filter((i) => g.imp[i] || g.pending[i]).length;
        if (taken < workers(c.size)) {
          for (const i of tiles) {
            const k = g.improvementsFor(c.owner, i)[0];
            if (!k) continue;
            const d = IMPROVEMENTS[k];
            const t = g.terrain[i];
            const rich = (k === IMP.FARM && (t === T.MEADOW || t === T.RIVER)) || (g.resource[i] && k !== IMP.FARM) ? 1 : 0;
            hints.push({ x: i % g.W, y: (i / g.W) | 0, cost: d.cost, green: d.growth > d.coin, can: g.me.coins >= d.cost, v: (d.growth + d.coin * 1.1 + rich * 1.5) / d.cost - dist(c, { x: i % g.W, y: (i / g.W) | 0 }) * 0.01 });
          }
          hints.sort((a, b) => b.v - a.v);
          hints.length = Math.min(hints.length, 8);
        }
      }
      v.setSelection({ city: c }, null, [], hints);
      return;
    }
    v.setSelection(s ? { tile: s.tile } : null);
  }

  select(sel) {
    this.sel = sel;
    if (sel?.city) this.tab = this.g.city(sel.city)?.owner === this.viewer.id ? this.tab : 'info';
    if (this.tab === 'info' && this.g.city(sel?.city)?.owner === this.viewer.id) this.tab = 'train';
    this.refresh();
    this.keepClear();
  }

  /** Slide the map if the panel covers what was chosen. */
  keepClear() {
    const g = this.g;
    const s = this.sel;
    if (!s || $('panel').hidden) return;
    const at = s.unit ? g.unit(s.unit) : s.city ? g.city(s.city) : { x: s.tile % g.W, y: (s.tile / g.W) | 0 };
    if (!at) return;
    const v = this.app.view;
    const r = $('panel').getBoundingClientRect();
    const [sx, sy] = v.tileToScreen(at.x + 0.5, at.y + 0.5);
    const pad = v.ppt * 1.6;
    if (sx > r.left - pad && sx < r.right + pad && sy > r.top - pad) {
      const free = r.top - 60;
      v.lookAt(at.x, at.y, { force: true, dur: 260, dy: v.vh / 2 - (60 + free / 2) });
    }
  }

  // -------------------------------------------------------------------------
  // The map

  tileAt(sx, sy) {
    const [tx, ty] = this.app.view.screenToTile(sx, sy);
    const x = Math.floor(tx);
    const y = Math.floor(ty);
    return this.g.inside(x, y) ? { x, y, i: y * this.g.W + x } : null;
  }

  hover(sx, sy) {
    const t = this.tileAt(sx, sy);
    this.app.view.hover = t ? t.i : -1;
    const v = this.app.view;
    const hit = t && (v.reach?.get(t.i)?.end || v.targets.some((q) => q.x === t.x && q.y === t.y));
    v.canvas.style.cursor = hit ? 'pointer' : '';
  }

  tap(sx, sy) {
    const g = this.g;
    const t = this.tileAt(sx, sy);
    if (!t) return this.select(null);
    const v = this.app.view;
    v.hover = t.i;
    play('tap');
    if (this.sel?.unit && this.myTurn) {
      const u = g.unit(this.sel.unit);
      if (u && u.owner === this.viewer.id) {
        if (v.targets.some((q) => q.x === t.x && q.y === t.y)) return this.order((q) => q.attack(u.id, t.x, t.y), u.id);
        if (v.reach?.get(t.i)?.end) return this.order((q) => q.move(u.id, t.x, t.y), u.id);
      }
    }
    // Tap again to go through what stands on a tile: the unit, the city, the land.
    const here = [];
    const u = g.unitAt(t.x, t.y);
    const c = g.cityAt(t.i);
    if (u) here.push({ unit: u.id });
    if (c) here.push({ city: c.id });
    if (!c) here.push({ tile: t.i });
    const same = here.findIndex((h) => (h.unit && h.unit === this.sel?.unit) || (h.city && h.city === this.sel?.city) || (h.tile !== undefined && h.tile === this.sel?.tile));
    if (same >= 0 && here.length === 1) return this.select(null);
    // A unit that is spent makes way for the city it stands in.
    if (same < 0 && u && c && u.owner === this.viewer.id && u.mp <= 0) return this.select({ city: c.id });
    return this.select(here[(same + 1) % here.length]);
  }

  /** Move or strike, and keep the unit chosen while it can do more. */
  async order(fn, id) {
    const ev = await this.app.act(fn);
    if (!ev) return;
    const g = this.g;
    const u = g.unit(id);
    if (this.sel?.unit !== id) return;
    const more = u && !g.over && (u.mp > 0 || g.units.some((b) => canAttack(g, u, b)) || (UNIT_CLASSES[u.cls].settler && !g.canFound(u)));
    this.select(more ? { unit: id } : null);
  }

  // -------------------------------------------------------------------------
  // Units left to move

  idleUnits() {
    const g = this.g;
    if (!this.app.myTurn() || g.over) return [];
    return g.unitsOf(this.viewer.id).filter((u) => u.mp > 0 && !u.moved && !u.acted && !u.guard);
  }

  nextUnit() {
    if (!this.myTurn) return;
    const list = this.idleUnits();
    if (!list.length) return this.select(null);
    const at = list.findIndex((u) => u.id === this.sel?.unit);
    const u = list[(at + 1) % list.length];
    this.app.view.lookAt(u.x, u.y);
    this.select({ unit: u.id });
  }

  // -------------------------------------------------------------------------
  // The panel

  panel() {
    const box = $('panel');
    const s = this.sel;
    let html = '';
    if (s?.unit) html = this.unitPanel(this.g.unit(s.unit));
    else if (s?.city) html = this.cityPanel(this.g.city(s.city));
    else if (s) html = this.tilePanel(s.tile);
    box.hidden = !html;
    if (this._html === html) return;
    const keep = box.scrollTop;
    const key = JSON.stringify(s) + this.tab;
    box.innerHTML = html;
    box.scrollTop = key === this._key ? keep : 0;
    this._html = html;
    this._key = key;
  }

  head(pic, title, sub, color) {
    return `<div class="head"><img class="pic" src="${pic}" alt=""><div><h2>${title}</h2><div class="sub">${color ? `<i class="dot" style="background:${color}"></i> ` : ''}${sub}</div></div><button class="x" data-a="close" aria-label="Close">✕</button></div>`;
  }

  unitPanel(u) {
    if (!u) return '';
    const g = this.g;
    const p = g.player(u.owner);
    const def = UNIT_CLASSES[u.cls];
    const i = u.y * g.W + u.x;
    const mine = u.owner === this.viewer.id && this.app.myTurn();
    const city = g.cityAt(i);
    const cover = city && city.owner === u.owner ? (city.buildings.includes('walls') ? 'behind walls' : 'in the city') : u.embarked ? 'afloat' : TERRAIN[g.terrain[i]].name.toLowerCase();
    let h = this.head(unitPic(u.cls, u.age, p.color, u.embarked && !def.naval), `${g.unitName(u)}${u.vet ? ' ★' : ''}`, `${esc(p.name)} · ${cover}`, p.color);
    h += `<div class="stats"><span>Health <b>${u.hp}/${u.maxHp}</b></span>`;
    if (!def.settler) h += `<span>Attack <b>${n1(attackOf(g, u))}</b></span>`;
    h += `<span>Defence <b>${n1(defenceOf(g, u))}</b></span>`;
    if (def.range > 1) h += `<span>Range <b>${def.range}</b></span>`;
    if (mine) h += `<span>Moves <b>${n1(u.mp)}</b></span>`;
    if (!u.vet && !def.settler && u.kills) h += `<span>Victories <b>${u.kills}/${VETERAN_KILLS}</b></span>`;
    h += '</div>';
    if (!mine) return h + this.stance(p);
    const b = [];
    if (def.settler) {
      const why = g.canFound(u);
      b.push(`<button class="btn go" data-a="found" ${why ? 'disabled' : ''}>Found a city</button>`);
      if (why) h += `<p class="muted small" style="margin:8px 0 0">${why}</p>`;
    }
    if (u.age < this.viewer.age && city && city.owner === u.owner) {
      const cost = upgradeCost(u.cls, u.age, this.viewer.age);
      b.push(`<button class="btn primary" data-a="upgrade" ${this.viewer.coins < cost ? 'disabled' : ''}>Become ${UNIT_NAMES[u.cls][this.viewer.age]} · ${coin} ${cost}</button>`);
    }
    if (g.imp[i] && g.owner[i] && g.atWar(u.owner, g.owner[i]) && !u.acted) b.push('<button class="btn primary" data-a="pillage">Pillage · +2 coins</button>');
    if (!u.moved && !u.acted) b.push(u.guard ? '<button class="btn" data-a="wake">Wake</button>' : `<button class="btn" data-a="guard" title="Stay here until woken. Resting heals and digs in.">${u.hp < u.maxHp ? 'Rest and heal' : 'Stand guard'}</button>`);
    b.push('<button class="btn" data-a="disband">Disband</button>');
    if (city && !city.owner) h += '<p class="gold small" style="margin:8px 0 0">Hold this village until your next turn and it joins you.</p>';
    else if (city && city.owner !== u.owner) h += '<p class="gold small" style="margin:8px 0 0">Hold this city until your next turn and it is yours.</p>';
    return `${h}<div class="row">${b.join('')}</div>`;
  }

  /** How things stand with another people, and the way to war. */
  stance(p) {
    const g = this.g;
    if (!this.app.myTurn() || p.id === this.viewer.id) return '';
    if (g.atWar(this.viewer.id, p.id)) return `<div class="foe">You are at war with the ${esc(p.name)}.</div>`;
    return `<div class="foe">You are at peace with the ${esc(p.name)}. Their land is closed to your army.<div class="row"><button class="btn primary" data-a="war" data-k="${p.id}">Declare war</button></div></div>`;
  }

  cityPanel(c) {
    if (!c) return '';
    const g = this.g;
    const i = c.y * g.W + c.x;
    const cl = climateOf(g.world, i);
    const p = c.owner ? g.player(c.owner) : null;
    const color = p ? p.color : NEUTRAL_COLOR;
    const pic = cityPic(p ? p.age : 0, cl, color, { capital: c.capital, village: c.village });
    if (!p) return this.head(pic, esc(c.name), 'A free village', color) + '<p class="muted" style="margin:10px 0 0">March a unit in and hold it until your next turn: the village joins your people.</p>';
    const sub = `${esc(p.name)}${c.capital ? ' · capital' : ''} · size ${c.size}`;
    if (c.owner !== this.viewer.id || !this.app.myTurn()) {
      const guard = g.unitAt(c.x, c.y);
      const what = [...c.buildings.map((b) => BUILDINGS[b].name), ...c.wonders.map((w) => WONDERS[w].name)].join(', ');
      return `${this.head(pic, esc(c.name), sub, color)}<div class="stats"><span>Guarded by <b>${guard ? g.unitName(guard) : 'no one'}</b></span></div>${what ? `<p class="muted small" style="margin:8px 0 0">${what}</p>` : ''}${this.stance(p)}`;
    }
    const need = growthNeeded(c.size);
    const gr = g.growthOf(c);
    const left = Math.max(1, Math.ceil((need - c.growth) / gr));
    const busy = Math.min(g.improvedCount(c), workers(c.size));
    let h = this.head(pic, esc(c.name), sub, color);
    h += `<div class="bar" title="${c.growth} of ${need}"><i style="width:${Math.min(100, (c.growth / need) * 100)}%"></i></div>
      <div class="stats"><span>${leaf} <b>+${gr}</b> · grows in ${left} turn${left > 1 ? 's' : ''}</span><span>${coin} <b>+${g.coinsOf(c)}</b></span><span>Land worked <b>${busy}/${workers(c.size)}</b></span></div>`;
    h += `<div class="tabs">${[['train', 'Train'], ['build', 'Build'], ['wonders', 'Wonders']].map(([k, l]) => `<button data-tab="${k}" class="${this.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div><div class="items">`;
    if (this.tab === 'build') h += this.buildItems(c, cl);
    else if (this.tab === 'wonders') h += this.wonderItems(c, cl);
    else h += this.trainItems(c);
    return `${h}</div>`;
  }

  item({ a, k, pic, name, text, cost, off = '', done = false }) {
    const p = this.viewer;
    const poor = !done && !off && p.coins < cost;
    return `<button class="item" data-a="${a}" data-k="${k}" ${off || done || poor ? 'disabled' : ''}><img class="p" src="${pic}" alt=""><span>${name}<small>${off || text}</small></span><span class="cost${done ? ' done' : poor ? ' bad' : ''}">${done ? 'Built' : `${coin} ${cost}`}</span></button>`;
  }

  trainItems(c) {
    const g = this.g;
    const p = this.viewer;
    const full = !!g.unitAt(c.x, c.y) && g.musterTile(c) < 0;
    const done = c.trained === g.turn;
    const free = freeUnits(g.citiesOf(p.id).length) - g.unitsOf(p.id).filter((u) => !UNIT_CLASSES[u.cls].settler).length;
    const rows = [];
    for (const [k, d] of Object.entries(UNIT_CLASSES)) {
      if (d.naval && g.coastTile(c) < 0) continue;
      const known = !d.tech || p.techs.includes(d.tech);
      if (!known && TECH[d.tech].age > p.age + 1) continue;
      let off = '';
      if (d.tech && !p.techs.includes(d.tech)) off = `Needs ${TECH[d.tech].name}`;
      else if (done) off = 'This city has trained a unit this turn';
      else if (!d.naval && full) off = 'There is no room round the city';
      else if (d.naval && g.unitAt(g.coastTile(c) % g.W, (g.coastTile(c) / g.W) | 0)) off = 'The harbour water is taken';
      const m = 1 + 0.35 * p.age;
      const text = d.settler ? 'Founds a new city on free land.' : `Attack ${n1(d.atk * m)} · defence ${n1(d.def * m)}${d.range > 1 ? ` · range ${d.range}` : ''}${d.move > 1 ? ` · moves ${d.move}` : ''}${d.vsCity ? ' · strong against cities' : ''}`;
      rows.push([known ? 0 : 1, this.item({ a: 'train', k, pic: unitPic(k, p.age, p.color), name: UNIT_NAMES[k][p.age], text, cost: g.unitPrice(c, k), off })]);
    }
    const h = rows.sort((a, b) => a[0] - b[0]).map((r) => r[1]).join('');
    return `${h}<p class="muted small" style="margin:4px 2px 0">${free > 0 ? `${free} more soldier${free > 1 ? 's' : ''} cost no upkeep.` : `Upkeep: ${g.upkeepOf(p.id)} coins a turn.`}</p>`;
  }

  buildItems(c, cl) {
    const g = this.g;
    const p = this.viewer;
    const rows = [];
    for (const [k, b] of Object.entries(BUILDINGS)) {
      const done = c.buildings.includes(k);
      const known = !b.tech || p.techs.includes(b.tech);
      if (!known && TECH[b.tech].age > p.age) continue;
      if (b.coastal && g.coastTile(c) < 0 && !done) continue;
      rows.push([done ? 2 : known ? 0 : 1, this.item({ a: 'build', k, pic: buildingPic(k, p.age, cl, p.color), name: b.name, text: b.text, cost: b.cost, done, off: known ? '' : `Needs ${TECH[b.tech].name}` })]);
    }
    return rows.sort((a, b) => a[0] - b[0]).map((r) => r[1]).join('');
  }

  wonderItems(c, cl) {
    const g = this.g;
    const p = this.viewer;
    let h = '';
    for (const [k, w] of Object.entries(WONDERS)) {
      const at = g.wonders[k] ? g.city(g.wonders[k]) : null;
      const known = p.techs.includes(w.tech);
      const off = at ? `Stands in ${esc(at.name)}` : known ? '' : `Needs ${TECH[w.tech].name}`;
      if (!known && !at && TECH[w.tech].age > p.age + 1) continue;
      h += this.item({ a: 'wonder', k, pic: wonderPic(k, cl, p.color), name: w.name, text: `${w.text} +${w.score} glory.`, cost: w.cost, off });
    }
    return h;
  }

  tilePanel(i) {
    const g = this.g;
    const t = g.terrain[i];
    const def = TERRAIN[t];
    const o = g.owner[i];
    const p = o ? g.player(o) : null;
    const cl = climateOf(g.world, i);
    const res = RESOURCES[g.resource[i]];
    const facts = [];
    if (!def.water && Number.isFinite(def.move)) facts.push(`${def.move > 1 ? `${def.move} moves to enter` : 'Easy going'}`);
    if (def.def !== 1) facts.push(`defence ×${def.def}`);
    if (def.deep) facts.push('needs Navigation');
    if (g.road[i]) facts.push('road');
    const imp = g.imp[i] || g.pending[i];
    const kinds = [1, 2, 3, 4].filter((k) => IMPROVEMENTS[k].on.includes(t));
    const pic = imp ? improvementPic(imp, p ? p.age : 0, cl, p ? p.color : NEUTRAL_COLOR) : kinds.length ? improvementPic(kinds[0], 0, cl, p ? p.color : NEUTRAL_COLOR) : isWater(t) ? improvementPic(IMP.FISHING, 0, cl, NEUTRAL_COLOR) : improvementPic(IMP.MINE, 0, cl, NEUTRAL_COLOR);
    let h = this.head(pic, `${def.name}${res ? ` · ${res.name}` : ''}`, `${p ? esc(p.name) : 'Free land'}${facts.length ? ` · ${facts.join(' · ')}` : ''}`, p?.color);
    if (imp) h += `<p style="margin:10px 0 0">${IMPROVEMENTS[imp].name}${g.pending[i] ? ', ready next turn' : ''}. <span class="muted">${IMPROVEMENTS[imp].text}</span></p>`;
    else if (o && o === this.viewer.id && this.app.myTurn()) {
      const rows = kinds.map((k) => {
        const d = IMPROVEMENTS[k];
        return this.item({ a: 'improve', k, pic: improvementPic(k, this.viewer.age, cl, this.viewer.color), name: d.name, text: d.text, cost: d.cost, off: g.canImprove(o, i, k) || '' });
      });
      const c = g.city(g.claim[i]);
      if (rows.length) {
        h += `<div class="items" style="margin-top:10px">${rows.join('')}</div>`;
        if (c && g.improvedCount(c) >= workers(c.size)) h += `<p class="muted small" style="margin:6px 2px 0">${esc(c.name)} already works all the land its people can. It will need to grow first.</p>`;
      }
    } else if (p && o !== this.viewer.id) h += this.stance(p);
    return h;
  }

  async panelClick(e) {
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      this.tab = tab.dataset.tab;
      this.panel();
      return;
    }
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled) return;
    const { a, k } = b.dataset;
    const s = this.sel;
    if (a === 'close') return void this.select(null);
    if (!this.myTurn) return;
    const act = (fn) => this.app.act(fn);
    const u = s?.unit ? this.g.unit(s.unit) : null;
    if (a === 'train') {
      const ev = await act((g) => g.buyUnit(s.city, k));
      if (ev) this.select({ city: s.city });
    } else if (a === 'build') await act((g) => g.buyBuilding(s.city, k));
    else if (a === 'wonder') await act((g) => g.buyWonder(s.city, k));
    else if (a === 'improve') {
      const { W } = this.g;
      const c = this.g.claim[s.tile];
      const ev = await act((g) => g.improve(s.tile % W, (s.tile / W) | 0, Number(k)));
      // Back to the city, whose other tiles wait.
      if (ev && c > 0) this.select({ city: c });
    } else if (a === 'found') {
      const ev = await act((g) => g.found(s.unit));
      if (ev) this.select({ city: ev[0].city });
    } else if (a === 'upgrade') await act((g) => g.upgrade(s.unit));
    else if (a === 'pillage') await act((g) => g.pillage(s.unit));
    else if (a === 'guard') {
      u.guard = true;
      this.app.save();
      if (this.idleUnits().length) this.nextUnit();
      else this.select(null);
    } else if (a === 'wake') {
      u.guard = false;
      this.refresh();
    } else if (a === 'disband') {
      const k2 = await openModal(`<h2>Send the ${this.g.unitName(u)} home?</h2><p>The unit is gone for good.</p><div class="row"><button class="btn primary" data-m="yes">Disband</button><button class="btn" data-m="close">Keep it</button></div>`);
      if (k2 === 'yes') await act((g) => g.disband(s.unit));
    } else if (a === 'war') await this.war(Number(k));
  }

  // -------------------------------------------------------------------------
  // Knowledge

  techs() {
    const g = this.g;
    const p = this.viewer;
    const html = () => {
      const have = TECHS.filter((t) => t.age === p.age && p.techs.includes(t.key)).length;
      const next = AGES[p.age + 1];
      let h = `<div class="top"><div><h2>Knowledge</h2><span class="muted">${coin} ${p.coins} coins${next ? ` · ${Math.max(0, techsNeeded(p.age) - have)} more from the ${AGES[p.age].name} to enter the ${next.name}` : ''}</span></div><button class="x" data-m="close" aria-label="Close">✕</button></div><div class="ages">`;
      // The present age first: that is where the choices are.
      const order = [p.age, ...(next ? [p.age + 1] : []), ...AGES.map((_, a) => a).filter((a) => a < p.age).reverse()];
      for (const a of order) {
        const list = TECHS.filter((t) => t.age === a);
        const known = list.filter((t) => p.techs.includes(t.key)).length;
        h += `<section class="age-block${a > p.age ? ' locked' : ''}"><h3>${AGES[a].name} <small>${a > p.age ? 'not yet reached' : `${known} of ${list.length}`}</small></h3><div class="techs">`;
        for (const t of list) {
          const mine = p.techs.includes(t.key);
          const cost = g.techCost(p.id, t.key);
          const can = !mine && this.myTurn && g.canResearch(p.id, t.key) && p.coins >= cost;
          h += `<button class="tech${mine ? ' known' : ''}${can ? ' can' : ''}" data-m="${t.key}" ${can ? '' : 'disabled'}><span>${t.name}</span><small>${t.text}</small><span class="cost${!mine && a <= p.age && p.coins < cost ? ' bad' : ''}">${mine ? 'Known' : `${coin} ${cost}`}</span></button>`;
        }
        h += '</div></section>';
      }
      return `${h}</div>`;
    };
    return openModal(html(), {
      wide: true,
      on: async (key, el, box) => {
        const at = p.age;
        const ev = await this.app.act((q) => q.research(key));
        if (!ev) return false;
        if (p.age > at) return true; // a new age: close and look at it
        box.innerHTML = html();
        return false;
      },
    });
  }

  // -------------------------------------------------------------------------
  // Peoples

  async war(pid) {
    const p = this.g.player(pid);
    const mine = strength(this.g, this.g.me.id);
    const theirs = strength(this.g, pid);
    const odds = theirs > mine * 1.3 ? 'Their army is stronger than yours.' : mine > theirs * 1.3 ? 'Your army is stronger than theirs.' : 'Your armies are about even.';
    const k = await openModal(`<h2>War with the ${esc(p.name)}?</h2><p>${odds}</p><div class="row"><button class="btn primary" data-m="yes">Declare war</button><button class="btn" data-m="close">Keep the peace</button></div>`);
    if (k === 'yes') await this.app.act((g) => g.declareWar(pid));
  }

  async peoples() {
    const g = this.g;
    const me = this.viewer;
    const list = [...g.players].sort((a, b) => b.score - a.score);
    let h = '<div class="top"><h2>Peoples of the world</h2><button class="x" data-m="close" aria-label="Close">✕</button></div><div class="peoples-list">';
    for (const p of list) {
      const cities = g.citiesOf(p.id).length;
      const war = p.id !== me.id && me.rel[p.id] === 'war';
      const other = g.players.filter((q) => q.alive && q !== p && q !== me && p.rel[q.id] === 'war').map((q) => esc(q.name));
      const line = p.alive ? `${p.by && !p.ai ? `${esc(p.by)} · ` : ''}${AGES[p.age].name} · ${cities} cit${cities === 1 ? 'y' : 'ies'} · ${g.unitsOf(p.id).length} units${other.length ? ` · at war with ${other.join(', ')}` : ''}` : 'Fallen';
      const btn = p.id === me.id || !p.alive || !this.myTurn ? '' : war ? `<button class="btn" data-m="peace:${p.id}">Offer peace</button>` : `<button class="btn primary" data-m="war:${p.id}">Declare war</button>`;
      h += `<div class="pl"><i class="dot" style="background:${p.color}"></i><span><b class="${war ? 'bad' : ''}">${esc(p.name)}${p.id === me.id ? ' (you)' : war ? ' · at war' : ''}</b><small>${line}</small></span><span style="text-align:right"><b class="gold">${p.score}</b>${btn ? `<div style="margin-top:4px">${btn}</div>` : ''}</span></div>`;
    }
    const last = g.chronicle.slice(-12).reverse();
    h += `</div>${last.length ? `<h3 style="margin:16px 0 6px;color:var(--gold)">Chronicle</h3>${last.map((c) => `<div class="small"><span class="muted">Turn ${c.turn}</span> ${esc(c.text)}</div>`).join('')}` : ''}`;
    const k = await openModal(h);
    const [what, id] = k.split(':');
    if (what === 'war') await this.war(Number(id));
    else if (what === 'peace') await this.app.act((q) => q.offerPeace(Number(id)));
  }

  async askPeace() {
    const g = this.g;
    for (const id of Object.keys(g.me.offers || {}).map(Number)) {
      const p = g.player(id);
      if (!p.alive || g.me.rel[id] !== 'war') {
        delete g.me.offers[id];
        continue;
      }
      const k = await openModal(`<h2>The ${esc(p.name)} ask for peace</h2><p>Their envoys wait at your gate. Peace closes both borders to armies.</p><div class="row"><button class="btn go" data-m="yes">Make peace</button><button class="btn primary" data-m="no">Fight on</button></div>`, { sticky: true });
      await this.app.act((q) => q.answerPeace(id, k === 'yes'));
    }
  }

  // -------------------------------------------------------------------------
  // Gifts for cities that grew

  async askRewards() {
    await this.askPeace();
    const g = this.g;
    if (!this.app.myTurn()) return;
    for (const c of g.citiesOf(g.me.id)) {
      if (!c.choice) continue;
      this.app.view.lookAt(c.x, c.y);
      const k = await openModal(`<h2>${esc(c.name)} has grown to size ${c.size}</h2><p class="muted" style="margin:4px 0 0">Choose what its people do next.</p><div class="choice">${c.choice.map((o) => `<button data-m="${o}"><b>${REWARDS[o].name}</b>${REWARDS[o].text}</button>`).join('')}</div>`, { sticky: true });
      await this.app.act((q) => q.chooseReward(c.id, k));
    }
  }

  // -------------------------------------------------------------------------
  // Turns

  startOfTurn() {
    this.sel = null;
    // Guards wake when an enemy comes near.
    const g = this.g;
    for (const u of g.unitsOf(g.me.id)) {
      if (u.guard && g.units.some((b) => b.owner !== u.owner && g.atWar(u.owner, b.owner) && !UNIT_CLASSES[b.cls].settler && dist(u, b) <= 2)) u.guard = false;
    }
    this.refresh();
  }

  passTo(p) {
    if (this._last === p.id) return Promise.resolve();
    this._last = p.id;
    this.refresh();
    return openModal(`<div style="text-align:center;padding:20px 0"><h2>${esc(p.name)}</h2><p>It is your turn. Take the screen.</p><button class="btn primary big" data-m="go">Begin turn ${this.g.turn}</button></div>`, { sticky: true });
  }

  /** Online: whom we wait for, whether the connection holds, and a way on if they are gone. */
  status() {
    const o = this.app.online;
    if (!o || this.app.busy) return;
    const g = this.g;
    const b = $('banner');
    const p = g.me;
    b.hidden = g.over || (o.mine && !o.offline);
    if (b.hidden) return;
    b.innerHTML = o.offline ? '<i class="dot" style="background:#e06a54"></i> No connection. Trying again' : `<i class="dot" style="background:${p.color}"></i> Waiting for ${esc(p.by || p.name)}${o.maySkip ? ' <button class="btn" id="btn-skip">Let the computer play this turn</button>' : ''}`;
    const s = $('btn-skip');
    if (s) s.onclick = () => o.skip();
  }

  turnBanner(p) {
    const b = $('banner');
    b.hidden = !p;
    if (p) b.innerHTML = `<i class="dot" style="background:${p.color}"></i> The ${esc(p.name)} take their turn`;
    $('btn-end').disabled = !!p;
    $('btn-next').hidden = true;
  }

  gameOver() {
    const g = this.g;
    const w = g.player(g.over.winner);
    const won = w && (this.app.online ? w.id === this.app.online.pid : !w.ai);
    const list = [...g.players].sort((a, b) => b.score - a.score);
    return openModal(`<h2>${won ? (!this.app.online && g.players.filter((p) => !p.ai).length > 1 ? `The ${esc(w.name)} win` : 'Victory') : w ? `The ${esc(w.name)} win` : 'The end'}</h2>
      <p>${g.over.reason === 'conquest' ? `The ${esc(w.name)} are the last people standing.` : `After ${g.opts.turns} turns the ${esc(w?.name || '')} stand first in glory.`}</p>
      <div class="peoples-list">${list.map((p, k) => `<div class="pl"><i class="dot" style="background:${p.color}"></i><span>${k + 1}. ${esc(p.name)}${p.by && !p.ai ? ` (${esc(p.by)})` : ''}<small>${p.alive ? `${AGES[p.age].name} · ${g.citiesOf(p.id).length} cities · ${p.kills} victories in battle` : 'Fallen'}</small></span><b class="gold">${p.score}</b></div>`).join('')}</div>
      <div class="row"><button class="btn primary" data-m="new">New game</button><button class="btn" data-m="close">Look at the world</button></div>`).then((k) => {
      if (k === 'new') this.app.home();
    });
  }

  // -------------------------------------------------------------------------
  // Menu, notes, toasts

  async menu() {
    const fast = this.app.fast;
    const o = this.app.online;
    const k = await openModal(`<div class="top"><h2>Hearth &amp; Banner</h2><button class="x" data-m="close" aria-label="Close">✕</button></div>
      <div style="display:grid;gap:8px"><button class="btn go" data-m="close">Back to the game</button><button class="btn" data-m="how">How to play</button><button class="btn" data-m="fast">${fast ? 'Show every rival move' : 'Skip through rival turns'}</button><button class="btn" data-m="sound">${soundOn() ? 'Turn sound off' : 'Turn sound on'}</button><button class="btn" data-m="home">${o ? 'Leave for now' : 'Save and leave'}</button>${o && !this.g.over ? '<button class="btn primary" data-m="quit">Give up your people</button>' : ''}</div>
      <p class="muted small">${o ? `Table ${o.code}. Your chair is kept: come back under Play with friends.` : 'The game is saved on this device after everything you do.'}</p>`);
    if (k === 'how') await howTo();
    else if (k === 'sound') setSound(!soundOn());
    else if (k === 'fast') {
      this.app.fast = !fast;
      try {
        window.localStorage.setItem('hb-fast', this.app.fast ? '1' : '0');
      } catch {
        // not remembered in a private window
      }
    } else if (k === 'home') this.app.home();
    else if (k === 'quit') {
      const sure = await openModal('<h2>Give up your people?</h2><p>The computer leads them from here. You cannot come back to this game.</p><div class="row"><button class="btn primary" data-m="yes">Give them up</button><button class="btn" data-m="close">Play on</button></div>');
      if (sure !== 'yes') return;
      await o.leave();
      this.app.home();
    }
  }

  escape() {
    if (!$('modal-back').hidden) closeModal();
    else if (this.sel) this.select(null);
    else this.menu();
  }

  note(events) {
    const g = this.g;
    const me = this.viewer.id;
    const nm = (id) => (id === me ? 'You' : `The ${g.player(id).name}`);
    for (const e of events || []) {
      let text = '';
      let at = null;
      let color = '';
      if (e.t === 'age') {
        text = `${nm(e.pid)} entered the ${AGES[e.age].name}${e.first ? ', before anyone else' : ''}`;
        color = g.player(e.pid).color;
      } else if (e.t === 'war') {
        text = e.b === me ? `The ${g.player(e.a).name} declared war on you!` : `${nm(e.a)} declared war on the ${g.player(e.b).name}`;
        color = '#e06a54';
      } else if (e.t === 'peace') text = `${nm(e.a)} and ${e.b === me ? 'you' : `the ${g.player(e.b).name}`} made peace`;
      else if (e.t === 'handover') text = `${g.player(e.pid).by || nm(e.pid)} left; the computer leads the ${g.player(e.pid).name}`;
      else if (e.t === 'peace-refused') text = e.a === me ? `The ${g.player(e.b).name} refuse your peace` : '';
      else if (e.t === 'peace-offer') text = e.a === me ? `Your offer waits for the ${g.player(e.b).name}` : '';
      else if (e.t === 'capture') {
        const c = g.city(e.city);
        if (e.to === me || e.from === me || e.from) {
          text = e.from === me ? `You lost ${c.name} to the ${g.player(e.to).name}` : e.from ? `${nm(e.to)} took ${c.name}` : `${c.name} joined you`;
          at = c;
          color = g.player(e.to).color;
        }
      } else if (e.t === 'occupy' && e.hit === me) {
        const c = g.city(e.city);
        text = `Enemies stand in ${c.name}! Drive them out this turn`;
        at = c;
        color = '#e06a54';
      } else if (e.t === 'eliminated') {
        text = `${e.pid === me ? 'Your people have' : `The ${g.player(e.pid).name} have`} fallen`;
        color = g.player(e.pid).color;
      } else if (e.t === 'wonder') {
        const c = g.city(e.city);
        text = `${nm(c.owner)} built the ${WONDERS[e.key].name}`;
        at = c;
        color = '#e8c46a';
      } else if (e.t === 'tech' && e.pid === me && e.free) text = `The Great Library taught you ${TECH[e.key].name}`;
      else if (e.t === 'die' && e.hit === me && g.me.id !== me) {
        text = `You lost ${UNIT_NAMES[e.cls][e.age]}`;
        at = { x: e.x, y: e.y };
        color = '#e06a54';
      } else if (e.t === 'pillage' && e.hit === me) {
        text = 'Your land was pillaged';
        at = { x: e.x, y: e.y };
        color = '#e06a54';
      }
      if (text) this.addNote(text, at, color);
    }
  }

  addNote(text, at, color) {
    const box = $('notes');
    const b = document.createElement('button');
    b.className = 'note';
    b.textContent = text;
    if (color) b.style.setProperty('--c', color);
    if (at) b.addEventListener('click', () => this.app.view.lookAt(at.x, at.y, { force: true }));
    b.addEventListener('animationend', () => b.remove());
    box.append(b);
    while (box.children.length > 5) box.firstChild.remove();
  }

  toast(text) {
    const d = document.createElement('div');
    d.className = 'toast';
    d.textContent = text;
    d.addEventListener('animationend', () => d.remove());
    $('toasts').append(d);
  }
}
