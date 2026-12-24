// The advisor: one short word at a time through a new player's first
// turns, chosen from what they have not yet done. It falls silent when the
// basics are behind them, or when they send it away.

import { TECHS, techsNeeded, AGES, workers, UNIT_CLASSES } from '../../engine/game/defs.js';
import { dist } from '../../engine/game/combat.js';

const KEY = 'hb-advice';
let off = false;
try {
  off = window.localStorage.getItem(KEY) === 'off';
} catch {
  // private window: advice shows
}

const name = (s) => String(s).replace(/[&<>"]/g, '');

export function advice(g, sel) {
  const p = g.me;
  if (off || p.ai || g.over || g.turn > 20) return null;
  const cities = g.citiesOf(p.id);
  const cap = g.city(p.capital) || cities[0];
  if (!cap) return null;
  const units = g.unitsOf(p.id);
  // An enemy or neutral town being held: say what comes next.
  const holder = units.find((u) => {
    const c = g.cityAt(u.y * g.W + u.x);
    return c && c.owner !== p.id;
  });
  if (holder && cities.length === 1) return { key: 'hold', text: 'Your unit holds the village. Stay there and end the turn: it will join you.' };
  // Put land to work.
  const spare = (c) => g.tilesOf(c).filter((i) => g.imp[i] || g.pending[i]).length < Math.min(2, workers(c.size));
  if (p.coins >= 2 && spare(cap)) {
    return sel?.city === cap.id
      ? { key: 'land2', text: 'Tap one of the prices on the map to send villagers to work there.' }
      : { key: 'land', text: `Tap ${name(cap.name)} to see which land your people can work.`, at: cap, sel: { city: cap.id } };
  }
  // March on the nearest village.
  const free = units.find((u) => u.mp > 0 && !u.moved && !u.guard && !UNIT_CLASSES[u.cls].settler);
  if (free && cities.length < 3) {
    const v = g.cities.filter((c) => c.alive && c.village && !g.unitAt(c.x, c.y)).sort((a, b) => dist(a, free) - dist(b, free))[0];
    if (v && dist(v, free) < 12) {
      return sel?.unit === free.id
        ? { key: `march2${v.id}`, text: `Tap a lit tile to march towards the free village of ${name(v.name)}.`, at: v }
        : { key: `march${free.id}`, text: `Your ${name(g.unitName(free))} can take the free village of ${name(v.name)}. Tap them.`, at: free, sel: { unit: free.id } };
    }
  }
  // Learn something.
  const can = TECHS.some((t) => g.canResearch(p.id, t.key) && g.techCost(p.id, t.key) <= p.coins);
  const left = techsNeeded(p.age) - TECHS.filter((t) => t.age === p.age && p.techs.includes(t.key)).length;
  if (can && p.age === 0) return { key: `learn${left}`, text: `Open 📜 Knowledge and learn something: ${left} more and the ${AGES[1].name} begins.`, open: true };
  if (units.length < 2 && p.coins >= 3) return { key: 'train', text: 'Train another unit in your capital: more hands to claim villages.', at: cap, sel: { city: cap.id } };
  if (g.turn <= 4 && !units.some((u) => u.mp > 0 && !u.moved && !u.guard)) return { key: 'end', text: 'Nothing more to do. End the turn.' };
  return null;
}

advice.stop = () => {
  off = true;
  try {
    window.localStorage.setItem(KEY, 'off');
  } catch {
    // silent for this visit only
  }
};
