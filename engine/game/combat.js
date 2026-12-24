// Combat. Every fight is worked out exactly, so a player can see the
// outcome before striking: the attacker's force against the defender's
// (each scaled by its health, its age, the ground, walls and rest), the
// damage the attacker deals, and the blow the defender returns if it
// survives and can reach back.

import { TERRAIN, UNIT_CLASSES, tierMult, isWater } from './defs.js';

const K = 4.5;

export function dist(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function attackOf(g, u, target) {
  const c = UNIT_CLASSES[u.cls];
  let a = c.atk * tierMult(u.age);
  if (u.vet) a *= 1.15;
  if (c.vsCity && target && g.cityAt(target.y * g.W + target.x)) a *= c.vsCity;
  return a;
}

/** A unit's own defence, before ground, walls and rest. */
export function baseDefence(u) {
  const c = UNIT_CLASSES[u.cls];
  return c.def * tierMult(u.age) * (u.vet ? 1.15 : 1);
}

/** A unit's defence where it stands (against `attacker`). */
export function defenceOf(g, u, attacker = null) {
  const c = UNIT_CLASSES[u.cls];
  let d = baseDefence(u);
  const i = u.y * g.W + u.x;
  const t = g.terrain[i];
  const city = g.cityAt(i);
  if (u.embarked && !c.naval) d *= 0.5;
  else if (city && city.owner === u.owner) {
    let walls = 1.5;
    if (city.buildings.includes('walls')) {
      walls = g.player(u.owner).techs.includes('feudalism') ? 3.5 : 3;
      if (attacker && g.player(attacker.owner).techs.includes('gunpowder') && UNIT_CLASSES[attacker.cls].vsCity) walls = 1.5 + (walls - 1.5) * 0.5;
    }
    d *= walls;
  } else if (!isWater(t)) d *= TERRAIN[t].def;
  if (u.rested && !(u.embarked && !c.naval)) d *= 1.25;
  return d;
}

/** Can `a` strike `b` from where it stands? */
export function canAttack(g, a, b) {
  if (!a || !b || a.owner === b.owner) return false;
  const ca = UNIT_CLASSES[a.cls];
  if (ca.settler || a.acted || !ca.atk) return false;
  if (a.embarked && !ca.naval) return false;
  if (!g.atWar(a.owner, b.owner)) return false;
  const d = dist(a, b);
  if (d > ca.range || d < 1) return false;
  // Land melee cannot strike warships; warships strike anything in range.
  const cb = UNIT_CLASSES[b.cls];
  if (cb.naval && !ca.naval && ca.range < 2) return false;
  return true;
}

/** The exact outcome of `a` attacking `b`: { dmg, ret, kills, dies }. */
export function preview(g, a, b) {
  const ca = UNIT_CLASSES[a.cls];
  const cb = UNIT_CLASSES[b.cls];
  const aF = attackOf(g, a, b) * (a.hp / a.maxHp);
  const dF = defenceOf(g, b, a) * (b.hp / b.maxHp);
  const total = aF + dF || 1;
  const dmg = Math.max(1, Math.round((aF / total) * attackOf(g, a, b) * K));
  const left = Math.max(0, b.hp - dmg);
  let ret = 0;
  const reach = cb.range >= dist(a, b) && cb.atk > 0 && !cb.settler && !(b.embarked && !cb.naval);
  // The blow back: the defender's share of the fight, at its own strength.
  if (left > 0 && reach) ret = Math.round((dF / total) * baseDefence(b) * K * 0.8 * (left / b.hp));
  if (ca.naval !== cb.naval && !reach) ret = 0;
  return { dmg, ret, kills: left <= 0, dies: left > 0 && a.hp - ret <= 0 };
}
