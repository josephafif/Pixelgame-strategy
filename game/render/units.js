// Unit sprites for Hearth & Banner: every kind of unit in the dress of its
// age, in its people's colour. A figure is about thirteen pixels tall and
// stands on its tile; riders, engines and ships are wider. Drawn
// procedurally on a pixel grid, lit from the upper left, outlined, cached.
// Every sprite faces right (the renderer mirrors it to face left) and has
// its anchor (ax, ay) at the feet, bottom centre.

import { Pix } from '../../client/render/pix.js';
import { cozy, mix } from '../../client/render/color.js';

const INK = '#2b1d26';
const cache = new Map();

const STEEL = { dark: '#5d5a62', base: '#8e8a8e', light: '#c3bfbb', hi: '#ece8df' };
const BRONZE = { dark: '#7a4f22', base: '#b07a36', light: '#d9a65a', hi: '#f2d08a' };
const WOOD = { dark: '#4e3420', base: '#74502f', light: '#9a7044', hi: '#bf9561' };
const HIDE = { dark: '#5e432c', base: '#8a6a44', light: '#a88758' };
const OLIVE = { dark: '#3e4a2a', base: '#5c6a3a', light: '#7a8a4e' };
const SKIN = '#e8b88e';
const SKIN_D = '#c48e66';
const HAIR = '#4a3020';

function tones(c) {
  return { dark: cozy(c, -0.3), base: c, light: cozy(c, 0.22), hi: cozy(c, 0.45) };
}

function cached(key, make) {
  let s = cache.get(key);
  if (!s) {
    const r = make();
    s = { canvas: r.p.toCanvas(), w: r.p.w, h: r.p.h, ax: r.ax, ay: r.ay };
    cache.set(key, s);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Figure parts. cx: body centre column; gy: ground row.

function legs(p, cx, gy, phase, col, boot) {
  const far = cozy(col, -0.25);
  const a = phase === 1 ? 1 : 0;
  // Two legs, 3 px; the stride alternates with the walk phase.
  p.vline(cx - 1, gy - 3, gy - 1, far);
  p.vline(cx, gy - 3, gy - 1, col);
  if (phase === 1) {
    p.set(cx - 2, gy - 1, far);
    p.set(cx + 1, gy - 1, col);
  }
  p.set(cx - 1 - a, gy, boot);
  p.set(cx + a, gy, boot);
}

function torso(p, cx, top, rows, col) {
  const t = tones(col);
  for (let y = top; y < top + rows; y++) {
    for (let x = cx - 2; x <= cx + 1; x++) p.set(x, y, x === cx - 2 ? t.dark : x === cx + 1 ? mix(t.base, t.dark, 0.4) : y === top ? t.light : t.base);
  }
}

function head(p, cx, top, gear, color) {
  for (let y = top; y < top + 3; y++) for (let x = cx - 1; x <= cx + 1; x++) p.set(x, y, SKIN);
  p.set(cx - 1, top + 2, SKIN_D);
  p.set(cx + 1, top + 1, INK); // eye
  const t = color ? tones(color) : null;
  switch (gear) {
    case 'hair':
      p.hline(cx - 1, cx + 1, top, HAIR);
      p.set(cx - 1, top + 1, HAIR);
      p.set(cx - 2, top + 1, HAIR);
      break;
    case 'cap': // bronze cap
      p.hline(cx - 1, cx + 1, top - 1, BRONZE.light);
      p.hline(cx - 2, cx + 1, top, BRONZE.base);
      break;
    case 'conical':
      p.set(cx, top - 2, STEEL.light);
      p.hline(cx - 1, cx + 1, top - 1, STEEL.base);
      p.hline(cx - 2, cx + 2, top, STEEL.dark);
      p.set(cx, top + 1, STEEL.base); // nasal
      break;
    case 'crest':
      p.hline(cx - 1, cx + 1, top - 1, STEEL.light);
      p.hline(cx - 2, cx + 1, top, STEEL.base);
      p.hline(cx - 2, cx + 1, top - 2, '#c8342a');
      p.set(cx - 2, top + 1, STEEL.base);
      break;
    case 'great':
      for (let y = top - 1; y < top + 3; y++) for (let x = cx - 1; x <= cx + 1; x++) p.set(x, y, y === top - 1 ? STEEL.light : STEEL.base);
      p.hline(cx, cx + 1, top + 1, INK); // visor slit
      p.set(cx - 1, top + 2, STEEL.dark);
      break;
    case 'tricorn':
      p.hline(cx - 2, cx + 2, top, '#2f2a2e');
      p.hline(cx - 1, cx + 1, top - 1, '#3e383c');
      break;
    case 'shako':
      p.rect(cx - 1, top - 2, 3, 2, '#2f2f36');
      p.hline(cx - 1, cx + 2, top, '#2f2f36');
      if (t) p.set(cx, top - 2, t.light);
      break;
    case 'helmet':
      p.hline(cx - 1, cx + 1, top - 1, OLIVE.light);
      p.hline(cx - 2, cx + 2, top, OLIVE.base);
      break;
    case 'kettle':
      p.hline(cx - 1, cx + 1, top - 1, STEEL.light);
      p.hline(cx - 3, cx + 2, top, STEEL.base);
      break;
    case 'morion':
      p.set(cx, top - 2, STEEL.light);
      p.hline(cx - 1, cx + 1, top - 1, STEEL.light);
      p.hline(cx - 3, cx + 2, top, STEEL.base);
      break;
    case 'slouch':
      p.hline(cx - 3, cx + 2, top, '#5a4a32');
      p.hline(cx - 1, cx + 1, top - 1, '#6e5a3e');
      break;
    case 'leather':
      p.hline(cx - 1, cx + 1, top - 1, HIDE.light);
      p.hline(cx - 2, cx + 1, top, HIDE.base);
      break;
    default:
      break;
  }
}

function line(p, x0, y0, x1, y1, col) {
  p.line(Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1), col);
}

/** A standing soldier. Returns the shoulder point for the weapon arm. */
function soldier(p, cx, gy, phase, o) {
  const legCol = o.legs || cozy(o.body, -0.35);
  legs(p, cx, gy, phase, legCol, o.boot || '#3b2a22');
  const top = gy - 3 - (o.rows || 5);
  torso(p, cx, top, o.rows || 5, o.body);
  if (o.belt) p.hline(cx - 2, cx + 1, top + (o.rows || 5) - 2, o.belt);
  if (o.armor === 'mail') for (let y = top; y < top + 3; y++) for (let x = cx - 2; x <= cx + 1; x++) if ((x + y) % 2 === 0) p.set(x, y, STEEL.base);
  if (o.armor === 'segments') for (let y = top; y < top + 3; y += 1) p.hline(cx - 2, cx + 1, y, y % 2 ? STEEL.light : STEEL.base);
  if (o.armor === 'plate') {
    p.hline(cx - 2, cx + 1, top, STEEL.light);
    p.hline(cx - 2, cx + 1, top + 1, STEEL.base);
  }
  if (o.trim) p.vline(cx, top, top + (o.rows || 5) - 1, o.trim);
  head(p, cx, top - 3, o.gear, o.color);
  return { sx: cx + 1, sy: top + 1, top };
}

// Weapons (drawn after the outline so they stay thin and crisp).
function spear(p, x, y, len = 9) {
  line(p, x, y + 4, x + 1, y - len + 4, WOOD.base);
  p.set(x + 1, y - len + 3, STEEL.light);
  p.set(x + 1, y - len + 2, STEEL.hi);
}
function club(p, x, y) {
  line(p, x, y, x + 3, y - 4, WOOD.base);
  p.set(x + 3, y - 5, WOOD.dark);
  p.set(x + 4, y - 4, WOOD.dark);
  p.set(x + 4, y - 5, WOOD.light);
}
function sword(p, x, y, steel = STEEL) {
  p.set(x, y, WOOD.dark);
  line(p, x + 1, y - 1, x + 3, y - 3, steel.light);
  p.set(x + 4, y - 4, steel.hi);
}
function bow(p, x, y) {
  for (let k = -4; k <= 4; k++) p.set(x + 2 - Math.round(Math.abs(k) * 0.35), y + k, WOOD.base);
  p.vline(x + 1, y - 3, y + 3, '#e8dcc0');
}
function crossbow(p, x, y) {
  p.hline(x, x + 4, y, WOOD.base);
  p.vline(x + 3, y - 2, y + 2, WOOD.dark);
  p.set(x + 4, y - 2, STEEL.base);
  p.set(x + 4, y + 2, STEEL.base);
}
function gun(p, x, y, len = 6, wood = WOOD.base, metal = STEEL.dark) {
  line(p, x - 1, y + 1, x + 1, y, wood);
  line(p, x + 1, y, x + len, y - 1, metal);
}
function sling(p, x, y, phase) {
  const a = phase ? -3 : 3;
  line(p, x, y, x + 2, y - 3, HIDE.base);
  p.set(x + 2 + (a > 0 ? 1 : -1), y - 4, '#9a9690');
}

function shield(p, kind, x, y, color) {
  const t = tones(color);
  if (kind === 'round') {
    p.ellipse(x, y, 2.4, 2.8, (dx, dy) => (dx * dx + dy * dy > 0.55 ? BRONZE.base : dx + dy < -0.4 ? t.light : t.base));
    p.set(Math.round(x), Math.round(y), BRONZE.light);
  } else if (kind === 'tall') {
    p.rect(x - 2, y - 3, 4, 7, t.base);
    p.vline(x - 2, y - 3, y + 3, t.light);
    p.set(x, y, '#e8c460');
    p.hline(x - 2, x + 1, y - 3, '#e8c460');
    p.hline(x - 2, x + 1, y + 3, '#e8c460');
  } else if (kind === 'kite') {
    for (let k = 0; k < 7; k++) {
      const w = k < 3 ? 2 : k < 5 ? 1 : 0;
      for (let dx = -w; dx <= w; dx++) p.set(x + dx, y - 3 + k, dx < 0 ? t.light : t.base);
    }
    p.vline(x, y - 3, y + 2, '#efe4c8');
  } else if (kind === 'wicker') {
    p.rect(x - 1, y - 3, 3, 6, WOOD.light);
    for (let k = -3; k < 3; k += 2) p.hline(x - 1, x + 1, y + k, t.base);
  }
}

function pennant(p, x, top, color) {
  const t = tones(color);
  p.vline(x, top, top + 9, WOOD.dark);
  p.rect(x + 1, top, 4, 3, t.base);
  p.hline(x + 1, x + 4, top, t.light);
  p.set(x + 5, top + 1, t.base);
}

// ---------------------------------------------------------------------------
// Kinds

const INF = [
  { body: HIDE.base, gear: 'hair', weapon: 'club' },
  { gear: 'cap', shield: 'round', weapon: 'spear' },
  { armor: 'mail', gear: 'conical', shield: 'round', weapon: 'sword', legs: '#5a4a3a' },
  { armor: 'segments', gear: 'crest', shield: 'tall', weapon: 'sword', legs: SKIN_D },
  { armor: 'mail', gear: 'great', shield: 'kite', weapon: 'sword', legs: STEEL.base },
  { gear: 'tricorn', weapon: 'musket', belt: '#efe6d2', legs: '#e8e0cc', boot: '#2f2a2e' },
  { body: '#2f3a5a', gear: 'shako', weapon: 'rifle', trim: true, legs: '#3a3a44', boot: '#2a2428' },
  { body: OLIVE.base, gear: 'helmet', weapon: 'rifle', band: true, legs: OLIVE.dark, boot: '#2a2428' },
];

function infantry(age, color, frame) {
  const p = new Pix(18, 20);
  const cx = 8;
  const gy = 18;
  const o = INF[age];
  const body = o.body || color;
  const s = soldier(p, cx, gy, frame, { ...o, body, color, trim: o.trim ? color : null });
  if (o.band) p.set(cx - 2, s.top + 1, color);
  if (o.shield) shield(p, o.shield, cx - 2, s.top + 2, color);
  p.outline(INK);
  if (o.weapon === 'club') club(p, s.sx, s.sy);
  else if (o.weapon === 'spear') spear(p, s.sx + 1, s.sy, 10);
  else if (o.weapon === 'sword') sword(p, s.sx + 1, s.sy + 1, age <= 1 ? BRONZE : STEEL);
  else if (o.weapon === 'musket') {
    gun(p, s.sx, s.sy + 1, 6);
    p.set(s.sx + 7, s.sy - 1, STEEL.hi); // bayonet
  } else if (o.weapon === 'rifle') gun(p, s.sx, s.sy + 1, age === 7 ? 5 : 6, age === 7 ? '#3a3226' : WOOD.base, '#2f2f36');
  return { p, ax: cx, ay: gy };
}

const ARC = [
  { body: HIDE.base, gear: 'hair', weapon: 'sling' },
  { body: '#e8dcc0', sash: true, gear: 'hair', weapon: 'bow', legs: SKIN_D },
  { gear: 'leather', weapon: 'bow', quiver: true },
  { gear: 'leather', weapon: 'bow', quiver: true, armor: 'plate' },
  { gear: 'kettle', weapon: 'crossbow' },
  { gear: 'morion', weapon: 'gun', armor: 'plate', legs: '#5a4a3a' },
  { body: '#3e5a3a', gear: 'slouch', weapon: 'longrifle', band: true, legs: '#4a4038' },
  { body: OLIVE.base, gear: 'helmet', weapon: 'mg', band: true, legs: OLIVE.dark, boot: '#2a2428' },
];

function archer(age, color, frame) {
  const p = new Pix(18, 20);
  const cx = 7;
  const gy = 18;
  const o = ARC[age];
  const body = o.body || color;
  const s = soldier(p, cx, gy, frame, { ...o, body, color });
  if (o.sash) p.line(cx - 2, s.top, cx + 1, s.top + 3, color);
  if (o.band) p.set(cx - 2, s.top + 1, color);
  if (o.quiver) {
    p.vline(cx - 3, s.top - 1, s.top + 2, HIDE.dark);
    p.set(cx - 3, s.top - 2, '#e8dcc0');
  }
  p.outline(INK);
  if (o.weapon === 'sling') sling(p, s.sx, s.sy, frame);
  else if (o.weapon === 'bow') bow(p, s.sx + 1, s.sy + 1);
  else if (o.weapon === 'crossbow') crossbow(p, s.sx, s.sy + 1);
  else if (o.weapon === 'gun') gun(p, s.sx, s.sy + 1, 6, WOOD.base, '#3a3a3a');
  else if (o.weapon === 'longrifle') gun(p, s.sx, s.sy + 1, 8, WOOD.base, '#2f2f36');
  else if (o.weapon === 'mg') {
    gun(p, s.sx, s.sy + 1, 6, '#2f2f36', '#2f2f36');
    p.set(s.sx + 4, s.sy + 2, '#2f2f36');
    p.set(s.sx + 5, s.sy + 3, '#2f2f36');
  }
  return { p, ax: cx, ay: gy };
}

const HORSE = { dark: '#4a2e1e', base: '#7a4f30', light: '#9c6a42', mane: '#2f1f18' };
const HORSE2 = { dark: '#5e554e', base: '#9a928a', light: '#c9c2b8', mane: '#4a423e' };

/** A horse facing right standing on row gy; returns the saddle point. */
function horse(p, x0, gy, phase, pal, cloth = null, armor = false) {
  const bob = phase ? 1 : 0;
  const by = gy - 5 - bob;
  const bx = x0 + 6;
  const rx = 4.6;
  const ry = 2;
  const stride = phase ? [1, -1, -1, 1] : [0, 0, 0, 0];
  const hips = [bx - rx + 1, bx - rx + 2, bx + rx - 2, bx + rx - 1];
  hips.forEach((hx, k) => {
    const farLeg = k === 1 || k === 2;
    const fx = Math.round(hx + stride[k]);
    p.line(Math.round(hx), Math.round(by + ry - 1), fx, gy - 1, farLeg ? pal.dark : pal.base);
    p.set(fx, gy, farLeg ? INK : '#3b2a22');
  });
  p.ellipse(bx, by, rx, ry, (dx, dy) => (dx * 0.6 + dy < -0.45 ? pal.light : dy > 0.45 ? pal.dark : pal.base));
  const nx = bx + rx - 1;
  p.line(Math.round(nx), Math.round(by - 1), Math.round(nx + 2), Math.round(by - 4), pal.base);
  p.line(Math.round(nx - 1), Math.round(by - 1), Math.round(nx + 1), Math.round(by - 4), pal.base);
  const hx = Math.round(nx + 1);
  const hy = Math.round(by - 5);
  p.rect(hx, hy, 3, 2, pal.base);
  p.set(hx + 3, hy + 1, pal.dark);
  p.set(hx, hy - 1, pal.dark);
  p.set(hx + 1, hy, INK);
  p.line(hx - 1, hy, Math.round(nx - 1), Math.round(by - 2), pal.mane);
  const tx = Math.round(bx - rx);
  p.line(tx, Math.round(by - 1), tx - 1, Math.round(by + 2), pal.mane);
  if (cloth) {
    const t = tones(cloth);
    p.ellipse(bx - 0.5, by + 0.5, rx + 0.4, ry + 1, (dx, dy) => (dy < -0.4 ? t.light : dy > 0.5 ? t.dark : t.base));
    for (let x = Math.round(bx - rx); x <= Math.round(bx + rx); x += 2) p.set(x, Math.round(by + ry + 2), t.dark);
  }
  if (armor) {
    p.ellipse(bx, by, rx, ry, (dx, dy) => ((Math.round(dx * 4) + Math.round(dy * 2)) % 2 ? STEEL.base : STEEL.light));
    p.rect(hx, hy, 3, 1, STEEL.light);
  }
  return { sx: Math.round(bx), sy: Math.round(by - ry) };
}

const CAV = [
  { pal: HORSE, gear: 'hair', body: HIDE.base, weapon: 'spear' },
  { chariot: true },
  { pal: HORSE, gear: 'leather', weapon: 'javelin', shield: true },
  { pal: HORSE2, gear: 'conical', weapon: 'lance', armor: true, mail: true },
  { pal: HORSE2, gear: 'great', weapon: 'lance', cloth: true, mail: true },
  { pal: HORSE, gear: 'tricorn', weapon: 'carbine' },
  { pal: HORSE, gear: 'shako', body: '#2f3a5a', weapon: 'saber', trim: true },
  { tank: true },
];

function cavalry(age, color, frame) {
  const o = CAV[age];
  if (o.tank) return tank(color, frame);
  if (o.chariot) return chariot(color, frame);
  const p = new Pix(24, 22);
  const gy = 20;
  const h = horse(p, 2, gy, frame, o.pal, o.cloth ? color : null, !!o.armor);
  const t = tones(o.body || color);
  // Rider.
  const sx = h.sx;
  const seat = h.sy;
  p.vline(sx, seat, seat + 2, cozy(o.body || color, -0.4));
  for (let y = seat - 4; y < seat; y++) for (let x = sx - 1; x <= sx + 1; x++) p.set(x, y, x === sx - 1 ? t.dark : y === seat - 4 ? t.light : t.base);
  if (o.mail) for (let y = seat - 4; y < seat - 1; y++) for (let x = sx - 1; x <= sx + 1; x++) if ((x + y) % 2 === 0) p.set(x, y, STEEL.base);
  if (o.trim) p.vline(sx, seat - 4, seat - 1, color);
  head(p, sx, seat - 7, o.gear, color);
  if (o.shield) shield(p, 'round', sx - 2, seat - 2, color);
  p.outline(INK);
  const hx = sx + 2;
  const hy = seat - 3;
  if (o.weapon === 'spear' || o.weapon === 'javelin') spear(p, hx, hy + 1, 9);
  else if (o.weapon === 'lance') {
    line(p, hx - 3, hy + 2, hx + 7, hy - 3, WOOD.light);
    p.set(hx + 8, hy - 4, STEEL.hi);
    const tt = tones(color);
    p.set(hx + 5, hy - 2, tt.base);
    p.set(hx + 6, hy - 1, tt.base);
  } else if (o.weapon === 'carbine') gun(p, hx - 1, hy + 1, 5);
  else if (o.weapon === 'saber') {
    line(p, hx, hy, hx + 2, hy - 5, STEEL.light);
    p.set(hx + 2, hy - 6, STEEL.hi);
  }
  return { p, ax: 11, ay: gy };
}

function chariot(color, frame) {
  const p = new Pix(26, 22);
  const gy = 20;
  horse(p, 10, gy, frame, HORSE, null, false);
  const t = tones(color);
  // Car and wheel behind the horse.
  p.rect(3, gy - 8, 6, 4, t.base);
  p.hline(3, 8, gy - 8, t.light);
  p.vline(3, gy - 8, gy - 5, t.dark);
  p.line(9, gy - 5, 12, gy - 5, WOOD.dark);
  p.ellipse(6, gy - 2, 2.6, 2.6, (dx, dy) => (dx * dx + dy * dy > 0.45 ? WOOD.dark : (Math.abs(dx) < 0.2 || Math.abs(dy) < 0.2) ? WOOD.light : null));
  // Driver.
  torso(p, 6, gy - 12, 4, color);
  head(p, 6, gy - 15, 'cap', color);
  p.outline(INK);
  spear(p, 8, gy - 11, 9);
  return { p, ax: 13, ay: gy };
}

function tank(color, frame) {
  const p = new Pix(24, 18);
  const gy = 16;
  const o = OLIVE;
  // Tracks.
  p.rect(2, gy - 4, 18, 4, '#3a3a36');
  for (let x = 3; x < 20; x += 2) p.set(x + (frame ? 1 : 0), gy - 1, '#5a5a54');
  p.hline(2, 19, gy - 4, '#4a4a44');
  // Hull and turret.
  p.rect(3, gy - 8, 16, 4, o.base);
  p.hline(3, 18, gy - 8, o.light);
  p.rect(7, gy - 11, 7, 3, o.base);
  p.hline(7, 13, gy - 11, o.light);
  p.set(9, gy - 7, color);
  p.set(10, gy - 7, color);
  p.set(9, gy - 6, color);
  p.set(10, gy - 6, color);
  p.outline(INK);
  p.hline(14, 22, gy - 10, '#2f2f2a');
  return { p, ax: 11, ay: gy };
}

const SIEGE = ['ram', 'ram', 'catapult', 'ballista', 'trebuchet', 'cannon', 'fieldgun', 'artillery'];

function siege(age, color, frame) {
  const kind = SIEGE[age];
  const p = new Pix(26, 24);
  const gy = 21;
  const t = tones(color);
  const wheel = (x, r = 2.4, col = WOOD.dark) => p.ellipse(x, gy - r, r, r, (dx, dy) => (dx * dx + dy * dy > 0.4 ? col : Math.abs(dx) < 0.25 || Math.abs(dy) < 0.25 ? WOOD.light : null));
  if (kind === 'ram') {
    // A roofed ram on wheels.
    p.rect(4, gy - 9, 14, 5, WOOD.base);
    for (let x = 4; x < 18; x += 3) p.vline(x, gy - 9, gy - 5, WOOD.dark);
    for (let k = 0; k < 8; k++) p.hline(4 + k, 17 - k, gy - 10 - k * 0.6, k < 2 ? HIDE.light : HIDE.base);
    p.hline(2, 20, gy - 6, WOOD.light);
    p.set(21, gy - 6, STEEL.base);
    wheel(7);
    wheel(15);
    p.rect(9, gy - 13, 3, 1, t.base);
  } else if (kind === 'catapult' || kind === 'ballista') {
    p.rect(4, gy - 6, 14, 2, WOOD.base);
    wheel(6);
    wheel(16);
    if (kind === 'catapult') {
      line(p, 8, gy - 6, 16, gy - 15, WOOD.light);
      p.ellipse(16, gy - 16, 1.6, 1.4, '#7a6a5a');
      p.vline(12, gy - 11, gy - 6, WOOD.dark);
    } else {
      p.hline(6, 19, gy - 9, WOOD.light);
      line(p, 13, gy - 13, 16, gy - 9, WOOD.dark);
      line(p, 13, gy - 5, 16, gy - 9, WOOD.dark);
      p.set(20, gy - 9, STEEL.hi);
    }
    p.rect(9, gy - 8, 3, 2, t.base);
  } else if (kind === 'trebuchet') {
    p.line(6, gy - 1, 11, gy - 16, WOOD.dark);
    p.line(16, gy - 1, 11, gy - 16, WOOD.dark);
    p.hline(5, 17, gy - 1, WOOD.base);
    line(p, 4, gy - 20, 18, gy - 13, WOOD.light);
    p.rect(16, gy - 13, 3, 3, '#6a6460');
    p.set(4, gy - 21, '#8a8078');
    p.rect(10, gy - 8, 3, 2, t.base);
  } else {
    // Gun barrel on a carriage.
    const metal = kind === 'cannon' ? BRONZE : kind === 'artillery' ? OLIVE : { dark: '#3a3a40', base: '#5a5a62', light: '#7a7a84', hi: '#9a9aa4' };
    p.rect(4, gy - 7, 10, 3, kind === 'artillery' ? OLIVE.dark : WOOD.base);
    const len = kind === 'artillery' ? 12 : kind === 'fieldgun' ? 10 : 9;
    for (let k = 0; k < len; k++) {
      const y = gy - 8 - Math.round(k * 0.35);
      p.set(8 + k, y, metal.base);
      p.set(8 + k, y - 1, metal.light);
    }
    if (kind === 'fieldgun') p.rect(9, gy - 12, 2, 5, '#4a4a52');
    wheel(9, 3, kind === 'artillery' ? '#2f2f2a' : WOOD.dark);
    p.rect(3, gy - 6, 2, 2, t.base);
  }
  // A crewman beside the engine.
  torso(p, 21, gy - 8, 4, color);
  legs(p, 21, gy, frame, cozy(color, -0.4), '#3b2a22');
  head(p, 21, gy - 11, age >= 7 ? 'helmet' : age >= 5 ? 'tricorn' : 'hair', color);
  p.outline(INK);
  return { p, ax: 12, ay: gy };
}

/** Ships of each age, about 24 px long. */
export function shipBody(age, color) {
  const p = new Pix(28, 22);
  const gy = 19;
  const wood = WOOD;
  const t = tones(color);
  if (age === 0) {
    p.hline(5, 21, gy - 2, wood.base);
    p.hline(6, 20, gy - 1, wood.dark);
    p.set(4, gy - 3, wood.base);
    p.set(22, gy - 3, wood.base);
    for (const x of [9, 13, 17]) {
      p.set(x, gy - 4, SKIN);
      p.set(x, gy - 3, t.base);
    }
  } else if (age <= 3) {
    p.hline(3, 23, gy - 4, wood.light);
    p.hline(3, 23, gy - 3, wood.base);
    p.hline(4, 22, gy - 2, wood.dark);
    p.set(2, gy - 6, wood.base);
    p.set(2, gy - 5, wood.base);
    p.set(24, gy - 5, wood.base);
    for (let x = 6; x <= 20; x += 2) p.line(x, gy - 2, x - 1, gy, wood.dark);
    p.vline(13, gy - 15, gy - 4, wood.dark);
    p.rect(9, gy - 14, 9, 7, age === 3 ? '#efe6d2' : '#e0d2b0');
    p.hline(9, 17, gy - 11, t.base);
    p.hline(9, 17, gy - 10, t.base);
    if (age >= 2) p.hline(4, 22, gy - 5, t.dark);
  } else if (age <= 5) {
    p.rect(3, gy - 6, 20, 4, wood.base);
    p.hline(3, 22, gy - 6, wood.light);
    p.hline(4, 21, gy - 2, wood.dark);
    p.rect(2, gy - 9, 5, 3, wood.light);
    p.rect(19, gy - 8, 4, 2, wood.light);
    p.vline(12, gy - 18, gy - 6, wood.dark);
    p.rect(8, gy - 17, 9, 9, '#f2eade');
    p.vline(12, gy - 17, gy - 9, t.base);
    p.hline(8, 16, gy - 13, t.base);
    if (age === 5) {
      p.vline(18, gy - 15, gy - 6, wood.dark);
      p.rect(16, gy - 14, 5, 6, '#f2eade');
      for (let x = 6; x <= 20; x += 3) p.set(x, gy - 4, INK);
    }
    p.set(12, gy - 19, t.base);
    p.set(13, gy - 19, t.base);
  } else if (age === 6) {
    p.rect(2, gy - 6, 22, 4, '#3a3a42');
    p.hline(2, 23, gy - 6, '#5a5a62');
    p.rect(8, gy - 9, 10, 3, '#e8e0d0');
    p.rect(12, gy - 14, 2, 5, t.base);
    p.set(13, gy - 16, '#8a8480');
    p.set(14, gy - 17, '#a8a4a0');
    p.hline(19, 23, gy - 8, '#2f2f36');
  } else {
    p.rect(1, gy - 6, 25, 4, '#56606c');
    p.hline(1, 25, gy - 6, '#76808c');
    p.rect(12, gy - 11, 6, 5, '#d8dcd8');
    p.rect(13, gy - 14, 3, 3, '#a8b0b8');
    p.hline(3, 9, gy - 8, '#3a4048');
    p.set(9, gy - 9, '#3a4048');
    p.rect(19, gy - 8, 3, 2, t.base);
  }
  p.outline(INK);
  return { p, ax: 13, ay: gy };
}

function ship(age, color) {
  return shipBody(age, color);
}

/** A land unit afloat: a small boat with the unit's colours aboard. */
function boat(age, color, frame) {
  const p = new Pix(22, 18);
  const gy = 15;
  const t = tones(color);
  const wood = age >= 6 ? { dark: '#2f2f36', base: '#4a4a52', light: '#6a6a72' } : WOOD;
  p.hline(3, 18, gy - 3, wood.light);
  p.hline(3, 18, gy - 2, wood.base);
  p.hline(4, 17, gy - 1, wood.dark);
  p.set(2, gy - 4, wood.base);
  p.set(19, gy - 4, wood.base);
  for (const x of [7, 10, 13]) {
    p.rect(x - 1, gy - 6, 2, 3, t.base);
    p.set(x - 1, gy - 7, SKIN);
    p.set(x, gy - 7, SKIN);
  }
  if (age >= 1 && age <= 5) {
    p.vline(10, gy - 13, gy - 4, WOOD.dark);
    p.rect(11, gy - 12, 4, 4, '#efe6d2');
    p.hline(11, 14, gy - 10, t.base);
  }
  p.outline(INK);
  if (frame) p.set(1, gy, '#cfe6e2');
  return { p, ax: 10, ay: gy };
}

function settler(age, color, frame) {
  const p = new Pix(26, 20);
  const gy = 18;
  const t = tones(color);
  // An ox, then a covered wagon.
  const ox = { dark: '#5a4632', base: '#8a6e50', light: '#a8896a', mane: '#3a2a20' };
  p.ellipse(19, gy - 5, 3.6, 2.2, (dx, dy) => (dy < -0.4 ? ox.light : dy > 0.4 ? ox.dark : ox.base));
  for (const x of [17, 18, 20, 21]) p.vline(x + (frame && (x === 17 || x === 20) ? 1 : 0), gy - 3, gy - 1, x === 18 || x === 21 ? ox.dark : ox.base);
  p.rect(22, gy - 8, 3, 3, ox.base);
  p.set(24, gy - 9, '#e8dcc0');
  p.set(22, gy - 9, '#e8dcc0');
  p.line(13, gy - 5, 16, gy - 5, WOOD.dark);
  p.rect(3, gy - 7, 11, 3, WOOD.base);
  for (let k = 0; k < 4; k++) p.hline(3 + (k === 0 ? 1 : 0), 13 - (k === 0 ? 1 : 0), gy - 8 - k, k === 3 ? '#f4ecdc' : k % 2 ? '#e8dcc0' : '#d8ccb0');
  p.hline(4, 12, gy - 12, '#f4ecdc');
  p.set(8, gy - 10, t.base);
  p.set(9, gy - 10, t.base);
  p.ellipse(5, gy - 2, 2.2, 2.2, (dx, dy) => (dx * dx + dy * dy > 0.4 ? WOOD.dark : null));
  p.ellipse(12, gy - 2, 2.2, 2.2, (dx, dy) => (dx * dx + dy * dy > 0.4 ? WOOD.dark : null));
  p.outline(INK);
  void age;
  return { p, ax: 13, ay: gy };
}

const MAKERS = { infantry, archer, cavalry, siege, ship, settler };

/**
 * The sprite of a unit. kind: unit class; age 0-7; frame 0/1 (walk);
 * embarked: a land unit at sea.
 */
export function unitSprite(cls, age, color, frame = 0, embarked = false) {
  const a = Math.max(0, Math.min(7, age | 0));
  const f = frame ? 1 : 0;
  if (embarked && cls !== 'ship') return cached(`b:${a}:${color}:${f}`, () => boat(a, color, f));
  return cached(`${cls}:${a}:${color}:${f}`, () => (MAKERS[cls] || infantry)(a, color, f));
}

export { pennant };
