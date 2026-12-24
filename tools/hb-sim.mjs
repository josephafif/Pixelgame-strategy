// Hearth & Banner: AI-only games, headless, for balancing.
// Usage: node tools/hb-sim.mjs [seed] [size] [players] [turns] [quiet]
import { Game } from '../engine/game/game.js';
import { installAI, aiTurn, strength } from '../engine/game/ai.js';
import { AGES } from '../engine/game/defs.js';

const [seed = '1', size = 'medium', n = '4', turns = '80', quiet = ''] = process.argv.slice(2);
const players = Array.from({ length: Number(n) }, (_, k) => ({ people: k, ai: true, difficulty: 'normal' }));
const t0 = performance.now();
const g = new Game({ seed: Number(seed), size, turns: Number(turns), players });
installAI(g);
let worst = 0;
let last = 0;
const firstAge = {};
while (!g.over) {
  const a = performance.now();
  aiTurn(g);
  g.endTurn();
  worst = Math.max(worst, performance.now() - a);
  for (const p of g.players) if (p.alive && firstAge[p.age] === undefined) firstAge[p.age] = g.turn;
  if (!quiet && g.turn !== last && g.turn % 10 === 0 && g.current === 0) {
    last = g.turn;
    console.log(`turn ${g.turn}: ` + g.players.map((p) => {
      const cs = g.citiesOf(p.id);
      const avg = cs.length ? (cs.reduce((s, c) => s + c.size, 0) / cs.length).toFixed(1) : 0;
      return `${p.name}${p.alive ? '' : '+'} ${AGES[p.age].key} c${cs.length}~${avg} u${g.unitsOf(p.id).length} $${p.coins}+${p.alive ? g.incomeOf(p.id) : 0} s${p.score} str${strength(g, p.id).toFixed(0)}`;
    }).join(' | '));
    const wars = [];
    for (const p of g.players) for (const q of g.players) if (p.id < q.id && p.rel[q.id] === 'war') wars.push(`${p.name}-${q.name}`);
    if (wars.length) console.log('   wars:', wars.join(', '));
  }
}
console.log(`over at turn ${g.turn}: ${g.over.reason}, winner ${g.player(g.over.winner)?.name}`);
console.log('first reached:', Object.entries(firstAge).map(([a, t]) => `${AGES[a].key}@${t}`).join(' '));
console.log('villages left', g.cities.filter((c) => c.village).length, 'cities', g.cities.filter((c) => c.alive && c.owner).length);
console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s, worst AI turn ${worst.toFixed(0)} ms`);
const kinds = {};
for (const e of g.chronicle) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
console.log('chronicle:', JSON.stringify(kinds));
console.log(g.chronicle.slice(-12).map((e) => `  t${e.turn}: ${e.text}`).join('\n'));
