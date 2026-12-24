// Playing a game from its log. Every copy of a game that applies the same
// entries in the same order is the same game, so an online table only has to
// agree on a list of entries:
//
//   { p, c: [name, ...args], h? }  player p gives a command (h: the state's
//                                  hash before an 'endTurn')
//   { skip: 1 }                    the computer plays this one turn for the
//                                  person whose turn it is
//   { p, leave: 1 }                p leaves; the computer leads their people
//
// The computer's own turns are never written down: they follow from the
// state. Everything here is a generator yielding lists of events, so the
// screen can show each step, or drain() it to catch up at once.

import { Game, GameError } from './game.js';
import { aiSteps, installAI } from './ai.js';

/** Play every computer turn until it is a person's turn or the game ends. */
export function* computers(g) {
  while (!g.over && g.me.ai) {
    yield* aiSteps(g);
    if (!g.over) yield g.endTurn();
  }
}

/** End the current turn and play the computers that follow. */
export function* finishTurn(g) {
  yield g.endTurn();
  yield* computers(g);
}

/** Apply one entry of the log. An entry that is not allowed changes nothing. */
export function* applyEntry(g, e) {
  if (g.over || !e) return;
  if (e.leave) {
    yield g.handOver(e.p);
    yield* computers(g);
    return;
  }
  if (e.skip) {
    const p = g.me;
    if (p.ai) return;
    p.ai = true;
    for (const c of g.citiesOf(p.id)) if (c.choice) yield g.chooseReward(c.id, g.aiReward(c, c.choice), true);
    yield* aiSteps(g);
    p.ai = false;
    if (!g.over) yield* finishTurn(g);
    return;
  }
  if (g.me.id !== e.p || g.me.ai || !Array.isArray(e.c)) return;
  if (e.c[0] === 'endTurn') {
    if (e.h !== undefined && e.h !== g.hash()) yield [{ t: 'desync', turn: g.turn }];
    yield* finishTurn(g);
    return;
  }
  try {
    yield g.run(e.c);
  } catch (err) {
    if (!(err instanceof GameError)) throw err;
  }
}

/** Run a generator of events to its end; returns the last events. */
export function drain(gen, each = null) {
  let last = [];
  for (const ev of gen) {
    each?.(ev);
    last = ev;
  }
  return last;
}

/** A game from its options and log, caught up to the present. */
export function replay(opts, log, each = null) {
  const g = new Game(opts);
  installAI(g);
  drain(computers(g), each);
  for (const e of log) drain(applyEntry(g, e), each);
  return g;
}
