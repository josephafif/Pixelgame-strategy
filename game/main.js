// Hearth & Banner: starting games, whose turn it is, playing the computer's
// turns on screen, saving, and the map's input (drag, pinch, wheel, tap).

import { Game, loadGame, GameError, COMMANDS } from '../engine/game/game.js';
import { installAI, aiTurn } from '../engine/game/ai.js';
import { computers, finishTurn as endOfTurn, applyEntry } from '../engine/game/replay.js';
import { Online, keepSeat } from './online.js';
import { Towns } from './render/towns.js';
import { View } from './render/view.js';
import { UI } from './ui/ui.js';
import { setupTitle } from './ui/title.js';
import { play, playEvents } from './ui/sound.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const SAVE = 'hearth-banner-save';

const app = { game: null, towns: null, view: null, ui: null, online: null, busy: false, fast: false, gen: 0 };
window.hearth = app;

try {
  app.fast = window.localStorage.getItem('hb-fast') === '1';
} catch {
  // private window: keep the default
}

// ---------------------------------------------------------------------------
// Games

function open(game, camera = null) {
  app.gen++;
  app.view?.destroy();
  installAI(game);
  app.game = game;
  app.towns = new Towns(game);
  app.towns.sync();
  app.view = new View($('map'), game, app.towns);
  app.view.invalidate();
  app.ui?.destroy();
  app.ui = new UI(app);
  app.busy = false;
  $('screen').hidden = true;
  $('ui').hidden = false;
  const p = app.ui.viewer;
  const home = game.city(p.capital);
  app.turnSeen = game.turn;
  if (camera) Object.assign(app.view, camera);
  else if (home) app.view.lookAt(home.x, home.y, { force: true, ppt: Math.max(app.view.minPpt(), window.innerWidth < 640 ? 34 : 44), dur: 10 });
}

export function start(opts) {
  leaveTable();
  open(new Game(opts));
  if (app.game.me.ai) finishTurn(true);
  else beginHuman([]);
}

/** Sit down at an online table whose game has begun. */
function sit(seat, room) {
  leaveTable();
  app.online = new Online(app, seat, room);
  keepSeat({ ...seat, with: room.seats.filter((s) => s.id !== seat.id).map((s) => s.name).join(', ') });
  if (q.get('table')) window.history.replaceState(null, '', location.pathname);
  open(app.online.build());
  carryOn();
  app.online.poll();
}

/** Stop following an online table (the seat stays ours). */
function leaveTable() {
  app.online?.destroy();
  app.online = null;
}

/** Another copy of the same game takes this one's place (the table had moved on). */
function swap(game) {
  const { cx, cy, ppt } = app.view;
  open(game, { cx, cy, ppt });
  carryOn();
}

function carryOn() {
  app.ui.refresh();
  if (app.game.over) app.ui.gameOver();
  else if (!app.online || app.online.mine) beginHuman([]);
  else app.ui.status();
}

function resume(text) {
  leaveTable();
  open(loadGame(text));
  app.ui.refresh();
  if (app.game.over) app.ui.gameOver();
  else app.ui.askRewards();
}

export function savedGame() {
  try {
    return window.localStorage.getItem(SAVE);
  } catch {
    return null;
  }
}

function save() {
  if (app.demo || app.online) return;
  try {
    if (app.game.over) window.localStorage.removeItem(SAVE);
    else window.localStorage.setItem(SAVE, JSON.stringify(app.game));
  } catch {
    // no room or no storage: the game goes on unsaved
  }
}

/** Show what changed in the world after some events. */
function refreshWorld() {
  app.towns.sync();
  app.view.invalidate();
}

const g0 = () => app.ui.viewer;

/** The game, noting every command given through it for the online table. */
function hand(g) {
  if (!app.online) return g;
  return new Proxy(g, {
    get(t, k) {
      const v = t[k];
      if (typeof v !== 'function') return v;
      if (!COMMANDS.includes(k)) return v.bind(t);
      return (...args) => {
        const ev = t.run([k, ...args]);
        app.online.push({ c: [k, ...args] });
        return ev;
      };
    },
  });
}

const myTurn = () => !app.game.over && !app.game.me.ai && (!app.online || app.online.mine);

/** Do something in the game as the current player. Returns its events, or null if it was refused. */
async function act(fn) {
  if (app.busy || !myTurn()) return null;
  let ev;
  try {
    ev = fn(hand(app.game));
  } catch (e) {
    if (!(e instanceof GameError)) throw e;
    app.ui.toast(e.message);
    return null;
  }
  app.busy = true;
  refreshWorld();
  app.ui.refresh();
  playEvents(ev, g0().id);
  await app.view.play(ev, { fast: app.fast });
  app.busy = false;
  app.ui.note(ev);
  app.ui.refresh();
  save();
  if (app.game.over) app.ui.gameOver();
  return ev;
}

/** Show each step of a run of turns; returns the events that opened the present turn, or null if the game was left. */
async function show(steps) {
  const g = app.game;
  const gen = app.gen;
  let ev = [];
  let shown = performance.now();
  let who = 0;
  for (const step of steps) {
    if (gen !== app.gen) return null;
    app.online?.watch(step);
    if (g.me.id !== who && !g.over) {
      who = g.me.id;
      if (g.me.ai) app.ui.turnBanner(g.me);
    }
    app.ui.note(ev);
    ev = [];
    if (step.some((e) => e.t === 'turn')) {
      ev = step;
      continue;
    }
    const visible = concerns(step);
    app.ui.note(step);
    if (visible) {
      refreshWorld();
      playEvents(step, g0().id);
      await app.view.play(step, { fast: true, follow: visible === 2 });
      shown = performance.now();
    } else if (performance.now() - shown > 14) {
      await frame();
      shown = performance.now();
    }
  }
  return gen === app.gen ? ev : null;
}

/** Show a run of turns, then hand over to the person whose turn it is. */
async function run(steps) {
  const g = app.game;
  app.busy = true;
  const before = myTurn();
  const ev = await show(steps);
  if (!ev) return;
  app.busy = false;
  if (g.turn !== app.turnSeen) {
    app.turnSeen = g.turn;
    app.towns.turn();
  }
  refreshWorld();
  app.ui.turnBanner(null);
  app.ui.refresh();
  if (g.over) {
    app.ui.gameOver();
    save();
  } else if (!myTurn()) app.ui.status();
  else if (!app.online || !before || ev.length) await beginHuman(ev);
}

/** End the turn, play every computer turn, and hand over to the next person. */
async function finishTurn(first = false) {
  const g = app.game;
  if (app.busy || g.over || (!first && !myTurn())) return;
  app.ui.select(null);
  if (!first) app.online?.push({ c: ['endTurn'], h: g.hash() });
  await run(first ? computers(g) : endOfTurn(g));
}

/** What the others at the table did. */
function remote(entries) {
  const g = app.game;
  return run((function* all() {
    for (const e of entries) yield* applyEntry(g, e);
  })());
}

/** 2: it touches the people at the screen, 1: it happens in view, 0: neither. */
function concerns(events) {
  const g = app.game;
  const v = app.view;
  let best = 0;
  const humans = new Set(app.online ? [app.online.pid] : g.players.filter((p) => !p.ai).map((p) => p.id));
  for (const e of events) {
    if (e.t === 'war' && (humans.has(e.a) || humans.has(e.b))) return 2;
    if ((e.t === 'attack' || e.t === 'occupy' || e.t === 'die') && e.hit && humans.has(e.hit)) return 2;
    const at = e.to || e.from || (e.x !== undefined ? e : null);
    if (at) {
      if (humans.has(g.owner[at.y * g.W + at.x]) && (e.t === 'attack' || e.t === 'pillage')) return 2;
      const [sx, sy] = v.tileToScreen(at.x + 0.5, at.y + 0.5);
      if (sx > 0 && sy > 0 && sx < v.vw && sy < v.vh) best = 1;
    }
  }
  return app.fast && best === 1 && !events.some((e) => e.t === 'attack') ? 0 : best;
}

async function beginHuman(ev) {
  const g = app.game;
  const people = g.players.filter((p) => !p.ai && p.alive);
  if (app.online) {
    if (document.hidden) document.title = 'Your turn · Hearth & Banner';
  } else if (people.length > 1) await app.ui.passTo(g.me);
  save();
  app.ui.note(ev);
  app.ui.refresh();
  app.ui.startOfTurn();
  play('turn');
  app.view.play(ev.filter((e) => ['grow', 'capture', 'heal'].includes(e.t)), { follow: false });
  await app.ui.askRewards();
}

const frame = () => new Promise((r) => requestAnimationFrame(r));

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.title = 'Hearth & Banner';
});

Object.assign(app, { act, finishTurn, start, resume, savedGame, save, q, sit, swap, remote, leaveTable, myTurn, status: () => app.ui?.status(), toast: (t) => app.ui?.toast(t) });

// ---------------------------------------------------------------------------
// Drawing

let last = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const v = app.view;
  if (!v) return;
  // Nothing moving: a gentle 30 frames a second saves the battery.
  const calm = !v.cam && !v.anims.length && !v.floaters.length && now - v.lastInput > 1200;
  if (calm && now - last < 32) return;
  last = now;
  v.frame(now);
}
requestAnimationFrame(loop);

// ---------------------------------------------------------------------------
// Input

const cv = $('map');
const ptrs = new Map();
let drag = null;
let pinch = null;
let moved = 0;
let downAt = 0;
const pos = (e) => [e.clientX, e.clientY];

cv.addEventListener('pointerdown', (e) => {
  if (!app.view || !app.ui) return;
  cv.setPointerCapture(e.pointerId);
  const [x, y] = pos(e);
  ptrs.set(e.pointerId, { x, y });
  app.view.lastInput = performance.now();
  if (ptrs.size === 1) {
    drag = { x, y, sx: x, sy: y };
    moved = 0;
    downAt = performance.now();
  } else {
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    drag = null;
  }
});
cv.addEventListener('pointermove', (e) => {
  if (!app.view || !app.ui) return;
  const [x, y] = pos(e);
  const p = ptrs.get(e.pointerId);
  app.view.lastInput = performance.now();
  if (!p) {
    app.ui.hover(x, y);
    return;
  }
  p.x = x;
  p.y = y;
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    app.view.zoomAt(d / Math.max(1, pinch.d), cx, cy);
    app.view.pan(cx - pinch.cx, cy - pinch.cy);
    pinch = { d, cx, cy };
    moved = 99;
  } else if (drag) {
    moved = Math.max(moved, Math.hypot(x - drag.sx, y - drag.sy));
    if (moved > 8) {
      cv.classList.add('drag');
      app.view.pan(x - drag.x, y - drag.y);
    }
    drag.x = x;
    drag.y = y;
  }
});
const up = (e) => {
  if (!ptrs.has(e.pointerId)) return;
  const [x, y] = pos(e);
  ptrs.delete(e.pointerId);
  cv.classList.remove('drag');
  if (ptrs.size < 2) pinch = null;
  if (drag && moved <= 8 && !ptrs.size && e.type === 'pointerup') app.ui?.tap(x, y, performance.now() - downAt > 500 || e.button === 2);
  if (!ptrs.size) drag = null;
};
cv.addEventListener('pointerup', up);
cv.addEventListener('pointercancel', up);
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('wheel', (e) => {
  if (!app.view) return;
  e.preventDefault();
  app.view.lastInput = performance.now();
  app.view.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX, e.clientY);
}, { passive: false });
window.addEventListener('resize', () => app.view?.resize());
window.addEventListener('keydown', (e) => {
  if (!app.ui || $('ui').hidden || e.target.closest?.('input, select')) return;
  const k = e.key;
  const v = app.view;
  v.lastInput = performance.now();
  const step = 90;
  if (k === 'Escape') app.ui.escape();
  else if (!$('modal-back').hidden) return;
  else if (k === 'Enter') {
    e.preventDefault();
    finishTurn();
  } else if (k === 'n' || k === 'Tab') {
    e.preventDefault();
    app.ui.nextUnit();
  } else if (k === 't') app.ui.techs();
  else if (k === '+' || k === '=') v.zoomAt(1.2);
  else if (k === '-') v.zoomAt(1 / 1.2);
  else if (k === 'ArrowLeft') v.pan(step, 0);
  else if (k === 'ArrowRight') v.pan(-step, 0);
  else if (k === 'ArrowUp') v.pan(0, step);
  else if (k === 'ArrowDown') v.pan(0, -step);
});

// ---------------------------------------------------------------------------
// Behind the title: a small world whose peoples play on their own.

async function backdrop() {
  leaveTable();
  app.gen++;
  const gen = app.gen;
  app.view?.destroy();
  app.ui?.destroy();
  app.ui = null;
  const g = new Game({ seed: 1 + Math.floor(Math.random() * 99999), size: 'tiny', turns: 0, players: [{ people: 1, ai: true }, { people: 0, ai: true }, { people: 3, ai: true }] });
  installAI(g);
  app.game = g;
  app.towns = new Towns(g);
  app.towns.sync();
  app.view = new View($('map'), g, app.towns);
  app.view.viewer = 0;
  const v = app.view;
  v.ppt = window.innerWidth < 640 ? 30 : 38;
  const c = g.city(g.players[0].capital);
  v.cx = c.x;
  v.cy = c.y;
  let n = 0;
  while (gen === app.gen && g.turn < 48 && !g.over) {
    aiTurn(g);
    g.endTurn();
    // Races through its youth, then takes its time.
    if (g.turn < 14) {
      await frame();
      continue;
    }
    if (g.current === 0) {
      app.towns.turn();
      v.invalidate();
      n++;
      await new Promise((r) => setTimeout(r, n < 3 ? 300 : 1600));
    } else await frame();
  }
}
app.backdrop = backdrop;

setupTitle(app);
if (!q.get('auto')) backdrop();
if (q.get('table')) app.invited(q.get('table').toUpperCase());
if (q.get('auto')) {
  const n = Number(q.get('players') || 4);
  start({
    seed: Number(q.get('seed') || 1),
    size: q.get('size') || 'small',
    turns: Number(q.get('turns') || 80),
    players: Array.from({ length: n }, (_, k) => ({ people: k, ai: k > 0 || q.get('watch') === '1', difficulty: q.get('diff') || 'normal' })),
  });
}

const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && secure && (!navigator.webdriver || q.get('sw'))) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
