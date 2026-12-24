// Small pictures for the panels: the same sprites as on the map, drawn
// into square canvases.

import { unitSprite } from '../render/units.js';
import { LANDMARK, WONDER_ART } from '../render/towns.js';
import { buildingSprite, CLIMATES } from '../../civ/render/buildings.js';
import { IMP } from '../../engine/game/defs.js';

const cache = new Map();
const PIC = 64;

/** Fit a sprite into a square picture at a whole-number scale where it can. */
function fit(s, size, back) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  if (back) {
    g.fillStyle = back;
    g.fillRect(0, 0, size, size);
  }
  const w = s.w ?? s.canvas.width;
  const h = s.h ?? s.canvas.height;
  let k = Math.min((size - 4) / w, (size - 4) / h);
  if (k >= 1) k = Math.floor(k);
  else g.imageSmoothingEnabled = true;
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.beginPath();
  g.ellipse(size / 2, size - 5, Math.min(size / 2 - 3, (w * k) / 2.2), 4, 0, 0, Math.PI * 2);
  g.fill();
  g.drawImage(s.canvas, Math.round((size - w * k) / 2), Math.round(size - 3 - h * k), w * k, h * k);
  return c.toDataURL();
}

function cached(key, make) {
  let u = cache.get(key);
  if (!u) cache.set(key, (u = make()));
  return u;
}

const GRASS = '#7b9f4f';
const WATER = '#4f8fa8';

export function unitPic(cls, age, color, embarked = false) {
  return cached(`u|${cls}|${age}|${color}|${embarked}`, () => fit(unitSprite(cls, age, color, 0, embarked), PIC, cls === 'ship' || embarked ? WATER : GRASS));
}

export function buildingPic(key, age, climate, color) {
  return cached(`b|${key}|${age}|${climate}|${color}`, () => {
    if (key === 'walls') return fit(buildingSprite({ kind: 'gate', w: 1, d: 1, era: age, climate: CLIMATES[climate], v: 10, color }), PIC, GRASS);
    const art = LANDMARK[key];
    return fit(buildingSprite({ kind: art[0], w: art[1], d: art[2], era: art[3] ?? age, climate: CLIMATES[climate], v: 3, color }), PIC, GRASS);
  });
}

export function wonderPic(key, climate, color) {
  return cached(`w|${key}|${climate}|${color}`, () => {
    const [kind, w, d, era] = WONDER_ART[key];
    return fit(buildingSprite({ kind, w, d, era, climate: CLIMATES[climate], v: 3, color }), PIC, GRASS);
  });
}

/** A city's face: its hall or a house of its age. */
export function cityPic(age, climate, color, { capital = false, village = false } = {}) {
  return cached(`c|${age}|${climate}|${color}|${capital}|${village}`, () => {
    const kind = village ? 'hut' : capital ? 'palace' : age ? 'house' : 'hut';
    const n = capital ? 2 : 1;
    return fit(buildingSprite({ kind, w: n, d: n, era: village ? 0 : age, climate: CLIMATES[climate], v: 5, color }), PIC, GRASS);
  });
}

export function improvementPic(kind, age, climate, color) {
  return cached(`i|${kind}|${age}|${climate}|${color}`, () => {
    if (kind === IMP.FISHING) return fit(unitSprite('ship', 0, color), PIC, WATER);
    const k = kind === IMP.LUMBER ? 'lumbercamp' : kind === IMP.MINE ? 'mine' : 'farm';
    return fit(buildingSprite({ kind: k, w: 2, d: 2, era: age, climate: CLIMATES[climate], v: 2, color }), PIC, GRASS);
  });
}
