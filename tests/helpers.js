// Shared by the tests: games played by the computer, and tables without a net.
import { Game } from '../engine/game/game.js';
import { installAI } from '../engine/game/ai.js';
import { computers } from '../engine/game/replay.js';
import { handleRooms } from '../server/rooms.js';

export function newGame(opts = {}) {
  const g = new Game({ seed: 5, size: 'tiny', turns: 0, players: [{ people: 0 }, { people: 1 }], ...opts });
  installAI(g);
  return g;
}

/** A game with only computer peoples, played until `turn`. */
export function selfPlay({ seed = 1, size = 'small', n = 3, turns = 80, until = Infinity } = {}) {
  const g = newGame({ seed, size, turns, players: Array.from({ length: n }, (_, k) => ({ people: k, ai: true, difficulty: 'normal' })) });
  for (const ev of computers(g)) {
    void ev;
    if (g.turn >= until) break;
  }
  return g;
}

/** Ask the table server without a network. */
export function asker(store) {
  return async (path, body = null, now = undefined) => {
    const r = await handleRooms(new Request(`http://x/api/rooms${path}`, body ? { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) } : {}), store, now);
    return { status: r.status, ...(await r.json()) };
  };
}
