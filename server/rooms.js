// Online tables. A table keeps who sits where, the options of its game, and
// the log of everything the players did (see engine/game/replay.js); the
// browsers work out the world from that. There is no game running here, so
// the same few requests work from a Netlify function and from the Node server.
//
//   GET  /api/rooms                 { ok: true }
//   POST /api/rooms                 { name, people, size, turns, seats, rivals, difficulty, pace }
//   GET  /api/rooms/CODE?v=n        the table, and the log from entry n
//   POST /api/rooms/CODE            { do: 'join' | 'people' | 'start' | 'play' | 'skip' | 'leave', ... }
//
// `store` needs get(key) → { data, etag } | null, set(key, data, etag | null)
// → boolean (false if somebody else wrote first), and may have sweep().

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PEOPLES = 8;
const SIZES = ['tiny', 'small', 'medium', 'large', 'huge'];
const LEVELS = ['easy', 'normal', 'hard', 'brutal'];
const TURNS = [50, 80, 120, 0];
/** How long the others wait before the computer may play somebody's turn (ms). */
export const PACE = { live: 3 * 60e3, slow: 24 * 3600e3 };
const MAX_BODY = 64 * 1024;
const MAX_LOG = 40000;
const MAX_BATCH = 400;

class Refused extends Error {
  constructor(status, message, more = {}) {
    super(message);
    this.status = status;
    this.more = more;
  }
}
const refuse = (status, message, more) => {
  throw new Refused(status, message, more);
};

const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const newCode = () => Array.from(random(5), (b) => LETTERS[b % LETTERS.length]).join('');
const newToken = () => Array.from(random(18), (b) => b.toString(16).padStart(2, '0')).join('');
const newSeed = () => random(4).reduce((a, b) => a * 256 + b, 0) % 999999 + 1;
const oneOf = (list, v, fallback) => (list.includes(v) ? v : fallback);
const between = (v, lo, hi, fallback) => (Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>&"]/g, '').trim().slice(0, 18) || 'Someone';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** What everybody may see of a table: never the tokens. */
function view(room, from, now) {
  const at = Math.max(0, Math.min(from, room.log.length));
  return {
    code: room.code,
    started: room.started,
    set: room.set,
    seats: room.seats.map((s) => ({ id: s.id, name: s.name, people: s.people, gone: !!s.gone })),
    opts: room.opts,
    v: room.log.length,
    from: at,
    log: room.log.slice(at),
    idle: now - room.at,
    pace: PACE[room.set.pace],
  };
}

function freePeople(room, wanted, but = null) {
  const taken = new Set(room.seats.filter((s) => s !== but).map((s) => s.people));
  if (!taken.has(wanted)) return wanted;
  for (let k = 0; k < PEOPLES; k++) if (!taken.has(k)) return k;
  return 0;
}

/** The game's options once everybody who will come has come: empty chairs go to the computer. */
function begin(room) {
  const { set } = room;
  const players = room.seats.map((s) => ({ people: s.people, ai: false, by: s.name }));
  const taken = new Set(players.map((p) => p.people));
  const total = Math.min(PEOPLES, Math.max(2, set.seats + set.rivals));
  for (let k = 0; players.length < total; k = (k + 1) % PEOPLES) {
    if (taken.has(k)) continue;
    taken.add(k);
    players.push({ people: k, ai: true, difficulty: set.difficulty });
  }
  room.opts = { seed: newSeed(), size: set.size, turns: set.turns, players };
  room.started = true;
}

/** An entry as it goes in the log, or null if it makes no sense. */
function entry(p, e) {
  if (!e || !Array.isArray(e.c) || !e.c.length || e.c.length > 5) return null;
  if (e.c.some((a) => !(typeof a === 'boolean' || (typeof a === 'number' && Number.isFinite(a)) || (typeof a === 'string' && a.length <= 24)))) return null;
  const out = { p, c: e.c };
  if (Number.isInteger(e.h)) out.h = e.h;
  if (typeof e.k === 'string' && e.k.length <= 12) out.k = e.k;
  return out;
}

async function create(body, store, now) {
  const set = {
    size: oneOf(SIZES, body.size, 'small'),
    turns: oneOf(TURNS, body.turns, 80),
    seats: between(body.seats, 2, PEOPLES, 2),
    rivals: 0,
    difficulty: oneOf(LEVELS, body.difficulty, 'normal'),
    pace: oneOf(Object.keys(PACE), body.pace, 'live'),
  };
  set.rivals = between(body.rivals, 0, PEOPLES - set.seats, 0);
  const seat = { name: cleanName(body.name), people: between(body.people, 0, PEOPLES - 1, 0), id: newCode(), token: newToken() };
  for (let tries = 0; tries < 8; tries++) {
    const code = newCode();
    const room = { code, set, started: false, opts: null, seats: [seat], log: [], made: now, at: now };
    if (await store.set(code, room, null)) return json(200, { ...view(room, 0, now), token: seat.token, id: seat.id });
  }
  return refuse(503, 'No free table just now. Try again.');
}

/** Change a table; `fn(room)` returns extra fields for the answer. Tried again if somebody else wrote first. */
async function change(code, store, now, from, fn) {
  for (let tries = 0; tries < 6; tries++) {
    const got = await store.get(code);
    if (!got) refuse(404, 'There is no such table.');
    const room = got.data;
    const more = fn(room);
    room.at = now;
    if (await store.set(code, room, got.etag)) return json(200, { ...view(room, from ?? room.log.length, now), ...more });
  }
  return refuse(503, 'The table is busy. Try again.');
}

function act(room, body, now) {
  const k = room.seats.findIndex((s) => s.token === body.token && typeof body.token === 'string');
  if (body.do === 'join') {
    if (k >= 0) return { token: room.seats[k].token, id: room.seats[k].id };
    if (room.started) refuse(409, 'That game has already begun.');
    if (room.seats.length >= room.set.seats) refuse(409, 'Every chair at that table is taken.');
    const seat = { name: cleanName(body.name), people: 0, id: newCode(), token: newToken() };
    seat.people = freePeople(room, between(body.people, 0, PEOPLES - 1, 0));
    room.seats.push(seat);
    return { token: seat.token, id: seat.id };
  }
  if (k < 0) refuse(403, 'You have no chair at that table.');
  if (body.do === 'people') {
    if (room.started) refuse(409, 'That game has already begun.');
    room.seats[k].people = freePeople(room, between(body.people, 0, PEOPLES - 1, 0), room.seats[k]);
    return {};
  }
  if (body.do === 'start') {
    if (room.started) return {};
    if (k !== 0) refuse(403, 'The one who set the table begins the game.');
    begin(room);
    return {};
  }
  if (body.do === 'leave') {
    if (!room.started) {
      room.seats.splice(k, 1);
      if (!room.seats.length) room.closed = true;
      return {};
    }
    if (!room.seats[k].gone) {
      room.seats[k].gone = true;
      room.log.push({ p: k + 1, leave: 1 });
    }
    return {};
  }
  if (!room.started) refuse(409, 'The game has not begun.');
  if (body.at !== room.log.length) refuse(409, 'The game has moved on.', { v: room.log.length, moved: true });
  if (room.log.length > MAX_LOG) refuse(409, 'This game has gone on for too long.');
  if (body.do === 'skip') {
    if (now - room.at < PACE[room.set.pace]) refuse(409, 'Give them a little longer.');
    room.log.push({ skip: 1, by: k + 1 });
    return {};
  }
  if (body.do === 'play') {
    if (!Array.isArray(body.log) || !body.log.length || body.log.length > MAX_BATCH) refuse(400, 'Nothing to play.');
    const list = body.log.map((e) => entry(k + 1, e));
    if (list.includes(null)) refuse(400, 'That is not a move.');
    room.log.push(...list);
    return {};
  }
  return refuse(400, 'What should happen?');
}

/** Answer a web-standard Request about tables with a Response. */
export async function handleRooms(request, store, now = Date.now()) {
  try {
    const url = new URL(request.url);
    const code = (url.pathname.match(/\/api\/rooms\/([A-Za-z]{5})\/?$/) || [])[1]?.toUpperCase();
    if (!code && !/\/api\/rooms\/?$/.test(url.pathname)) refuse(404, 'There is no such table.');
    if (request.method === 'GET') {
      if (!code) return json(200, { ok: true });
      const got = await store.get(code);
      if (!got || got.data.closed) refuse(404, 'There is no such table.');
      return json(200, view(got.data, Number(url.searchParams.get('v')) || 0, now));
    }
    if (request.method !== 'POST') refuse(405, 'Ask with GET or POST.');
    const text = await request.text();
    if (text.length > MAX_BODY) refuse(413, 'That is too much at once.');
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      refuse(400, 'That cannot be read.');
    }
    if (!body || typeof body !== 'object') refuse(400, 'That cannot be read.');
    if (!code) {
      const res = await create(body, store, now);
      await store.sweep?.(now);
      return res;
    }
    return await change(code, store, now, Number.isInteger(body.at) ? body.at : null, (room) => {
      if (room.closed) refuse(404, 'There is no such table.');
      return act(room, body, now);
    });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return json(e.status, { error: e.message, ...e.more });
  }
}
