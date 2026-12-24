// A seat at an online table: sends what this player does, fetches what the
// others did, and keeps the two in step (see engine/game/replay.js for how a
// log becomes a game, and server/rooms.js for the other end).

import { replay, applyEntry, drain } from '../engine/game/replay.js';

const API = new URL('../api/rooms', import.meta.url).href;
const SEATS = 'hb-seats';

export class OnlineError extends Error {
  constructor(message, status = 0, more = {}) {
    super(message);
    this.status = status;
    this.more = more;
  }
}

async function call(path, body = null) {
  let res;
  try {
    res = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  } catch {
    throw new OnlineError('No connection.');
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new OnlineError(res.status === 404 ? 'Online play is not available here.' : 'The server did not answer.', res.status === 404 ? 404 : 0);
  if (!res.ok) throw new OnlineError(data.error || 'That did not work.', res.status, data);
  return data;
}

export const tables = {
  look: (code, v = 0) => call(`/${code}?v=${v}`),
  make: (opts) => call('', opts),
  tell: (code, body) => call(`/${code}`, body),
};

// ---------------------------------------------------------------------------
// The seats this device holds

export function seats() {
  try {
    return JSON.parse(window.localStorage.getItem(SEATS) || '[]');
  } catch {
    return [];
  }
}

function store(list) {
  try {
    window.localStorage.setItem(SEATS, JSON.stringify(list.slice(0, 12)));
  } catch {
    // no storage: the seat lasts as long as the page
  }
}
export const keepSeat = (s) => store([s, ...seats().filter((q) => q.code !== s.code)]);
export const dropSeat = (code) => store(seats().filter((q) => q.code !== code));

// ---------------------------------------------------------------------------

const key = () => Math.random().toString(36).slice(2, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Online {
  /** `app` supplies remote(entries), swap(game), status() and toast(text). */
  constructor(app, seat, room) {
    this.app = app;
    this.code = seat.code;
    this.token = seat.token;
    this.pid = room.seats.findIndex((s) => s.id === seat.id) + 1;
    this.room = room;
    this.v = room.v; // entries of the log that are in the game on this screen
    this.out = []; // done here, not yet at the table
    this.offline = false;
    this.closed = false;
    this.idleSince = Date.now() - room.idle;
    this.quiet = 0;
    this.stop = new AbortController();
    const opt = { signal: this.stop.signal };
    // Look at once when the page comes back; hand in what is left when it goes.
    document.addEventListener('visibilitychange', () => (document.hidden ? this.farewell() : this.wake()), opt);
    window.addEventListener('pagehide', () => this.farewell(), opt);
    window.addEventListener('online', () => this.wake(), opt);
  }

  /** The game as it stands at the table. */
  build() {
    this.lost = false;
    return replay(this.room.opts, this.room.log, (ev) => this.watch(ev));
  }

  watch(ev) {
    if (ev.some((e) => e.t === 'desync')) this.lost = true;
  }

  destroy() {
    this.farewell();
    this.closed = true;
    clearTimeout(this.timer);
    this.stop.abort();
  }

  get mine() {
    return !this.app.game.over && this.app.game.me.id === this.pid;
  }

  /** May the computer play for the one everybody waits for? */
  get maySkip() {
    return !this.mine && !this.app.game.over && Date.now() - this.idleSince > this.room.pace;
  }

  // -- Sending ---------------------------------------------------------------

  push(entry) {
    this.out.push({ ...entry, k: key() });
    clearTimeout(this.sendTimer);
    // A turn is handed in at once; single moves are gathered for a moment.
    if (entry.c[0] === 'endTurn') this.flush();
    else this.sendTimer = setTimeout(() => this.flush(), 1200);
  }

  async flush() {
    clearTimeout(this.sendTimer);
    if (this.sending || this.closed) return;
    this.sending = true;
    let wait = 1000;
    while (this.out.length && !this.closed) {
      const batch = this.out.slice(0, 300);
      try {
        const r = await tables.tell(this.code, { do: 'play', token: this.token, at: this.v, log: batch });
        this.out.splice(0, batch.length);
        this.v = r.v;
        this.idleSince = Date.now();
        this.setOffline(false);
        wait = 1000;
      } catch (e) {
        if (e.more?.moved) {
          await this.rebuild();
        } else if (e.status >= 400 && e.status < 500) {
          this.out = [];
          this.app.toast(e.message);
          await this.rebuild();
        } else {
          this.setOffline(true);
          await sleep(wait);
          wait = Math.min(15000, wait * 2);
        }
      }
    }
    this.sending = false;
    this.quiet = 0;
    this.poll();
  }

  /** The page is closing or hidden: what is unsent goes out without waiting for an answer. */
  farewell() {
    if (!this.out.length || this.closed || this.sending) return;
    const log = this.out.slice(0, 300);
    navigator.sendBeacon?.(`${API}/${this.code}`, JSON.stringify({ do: 'play', token: this.token, at: this.v, log }));
  }

  /** The table has moved on without us: start over from its log, and play again what it has not seen. */
  async rebuild() {
    let room;
    for (let wait = 1000; !this.closed; wait = Math.min(15000, wait * 2)) {
      try {
        room = await tables.look(this.code);
        break;
      } catch (e) {
        if (e.status === 404) return;
        this.setOffline(true);
        await sleep(wait);
      }
    }
    if (this.closed || !room) return;
    this.setOffline(false);
    this.room = room;
    this.v = room.v;
    const seen = new Set(room.log.map((e) => e.k).filter(Boolean));
    const g = this.build();
    this.out = this.out.filter((e) => !seen.has(e.k) && g.me.id === this.pid);
    for (const e of this.out) drain(applyEntry(g, { ...e, p: this.pid, h: undefined }));
    await this.app.swap(g);
  }

  // -- Fetching --------------------------------------------------------------

  wake() {
    this.quiet = 0;
    if (this.out.length) this.flush();
    else this.poll(true);
  }

  poll(now = false) {
    clearTimeout(this.timer);
    if (this.closed || this.app.game.over) return;
    // Often at first, seldom when nothing happens, and hardly at all on our own turn.
    const calm = Math.min(20000, 2000 + this.quiet * 400);
    const wait = now ? 0 : this.mine ? 60000 : document.hidden ? Math.max(20000, calm) : calm;
    this.timer = setTimeout(() => this.fetch(), wait);
  }

  async fetch() {
    if (this.fetching || this.sending || this.out.length || this.app.busy) return this.poll();
    this.fetching = true;
    try {
      const r = await tables.look(this.code, this.v);
      this.setOffline(false);
      this.idleSince = Date.now() - r.idle;
      this.room = { ...r, log: this.room.log };
      this.quiet++;
      // Something done here meanwhile would be out of order: sending it sorts that out.
      if (r.log.length && !this.app.busy && !this.sending && !this.out.length && r.from === this.v) {
        this.quiet = 0;
        this.v = r.v;
        await this.app.remote(r.log);
        if (this.lost && !this.retried) {
          // Our copy drifted: read the whole log again, once.
          this.retried = true;
          await this.rebuild();
        }
      }
      this.app.status();
    } catch (e) {
      if (!(e instanceof OnlineError)) throw e;
      if (e.status === 404) this.app.toast(e.message);
      this.setOffline(true);
      this.quiet += 4;
    } finally {
      this.fetching = false;
    }
    this.poll();
  }

  setOffline(v) {
    if (this.offline === v) return;
    this.offline = v;
    this.app.status();
  }

  async skip() {
    try {
      await tables.tell(this.code, { do: 'skip', token: this.token, at: this.v });
    } catch (e) {
      this.app.toast(e.message);
    }
    this.wake();
  }

  async leave() {
    try {
      await tables.tell(this.code, { do: 'leave', token: this.token });
    } catch (e) {
      this.app.toast(e.message);
    }
    dropSeat(this.code);
  }
}
