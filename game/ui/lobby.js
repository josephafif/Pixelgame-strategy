// Setting an online table, joining one, and waiting for the others.

import { PEOPLES, MAP_SIZES, DIFFICULTY } from '../../engine/game/defs.js';
import { tables, seats, keepSeat, dropSeat } from '../online.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const pick = { seats: 2, rivals: 2, size: 'medium', turns: 80, difficulty: 'normal', pace: 'live', people: 0 };

const seg = (name, options) => `<div class="seg" data-seg="${name}">${options.map(([v, label]) => `<button type="button" data-v="${v}" class="${String(v) === String(pick[name]) ? 'on' : ''}">${label}</button>`).join('')}</div>`;

function myName(v) {
  try {
    if (v !== undefined) window.localStorage.setItem('hb-name', v);
    return window.localStorage.getItem('hb-name') || '';
  } catch {
    return v || '';
  }
}

/** The online part of the title screen. `sit(seat, room)` opens a game that has begun. */
export function setupLobby({ show, back, sit }) {
  const box = $('online');
  let gen = 0; // stops the waiting loop of a view that is gone
  let note = '';

  const fail = (e) => {
    note = e.message;
    const el = box.querySelector('.err');
    if (el) el.textContent = note;
  };

  const nameField = () => `<label class="field"><span>Your name</span><input id="on-name" maxlength="18" autocomplete="nickname" value="${esc(myName())}" placeholder="Name"></label>`;
  const readName = () => {
    const el = $('on-name');
    if (!el) return myName();
    const v = el.value.trim();
    if (!v) {
      el.focus();
      throw new Error('What shall the others call you?');
    }
    return myName(v);
  };

  async function enter(seat) {
    const room = await tables.look(seat.code);
    if (room.started) sit(seat, room);
    else table(seat, room);
  }

  function front(code = '') {
    gen++;
    show('online');
    const mine = seats();
    box.innerHTML = `
      ${nameField()}
      ${mine.length ? `<div><h3>Your tables</h3><div class="mine">${mine.map((s) => `<button type="button" class="btn row-btn" data-open="${s.code}"><b>${s.code}</b><small>${esc(s.with || 'Open')}</small></button>`).join('')}</div></div>` : ''}
      <div><h3>Join a friend</h3><div class="join"><input id="on-code" maxlength="5" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="CODE" aria-label="The table's code" value="${esc(code)}"><button type="button" class="btn go" data-join>Join</button></div></div>
      <div><h3>Set a new table</h3><button type="button" class="btn primary big" data-make style="width:100%">Choose the world</button></div>
      <p class="err bad" role="alert">${esc(note)}</p>
      <button type="button" class="btn" data-back>Back</button>`;
    note = '';
    box.onclick = async (e) => {
      const t = e.target;
      try {
        if (t.closest('[data-back]')) back();
        else if (t.closest('[data-make]')) {
          readName();
          make();
        } else if (t.closest('[data-open]')) {
          const s = seats().find((q) => q.code === t.closest('[data-open]').dataset.open);
          try {
            await enter(s);
          } catch (err) {
            if (err.status === 404) {
              dropSeat(s.code);
              note = 'That table has been cleared away.';
              front();
            } else throw err;
          }
        } else if (t.closest('[data-join]')) await join($('on-code').value.trim().toUpperCase());
      } catch (err) {
        fail(err);
      }
    };
    $('on-code').onkeydown = (e) => {
      if (e.key === 'Enter') box.querySelector('[data-join]').click();
    };
  }

  async function join(code) {
    if (!/^[A-Z]{5}$/.test(code)) throw new Error('A code has five letters.');
    const held = seats().find((s) => s.code === code);
    if (held) return enter(held);
    const name = readName();
    const r = await tables.tell(code, { do: 'join', name, people: pick.people });
    const seat = { code, token: r.token, id: r.id };
    keepSeat(seat);
    return table(seat, r);
  }

  function make() {
    gen++;
    const free = 8 - pick.seats;
    pick.rivals = Math.min(pick.rivals, free);
    box.innerHTML = `
      <div><h3>People at the table</h3>${seg('seats', [2, 3, 4, 5, 6, 7, 8].map((n) => [n, n]))}</div>
      <div><h3>Computer rivals</h3>${seg('rivals', Array.from({ length: Math.min(6, free) + 1 }, (_, n) => [n, n]))}</div>
      ${pick.rivals ? `<div><h3>How clever are they?</h3>${seg('difficulty', Object.entries(DIFFICULTY).map(([k, d]) => [k, d.name]))}</div>` : ''}
      <div><h3>World</h3>${seg('size', Object.keys(MAP_SIZES).map((k) => [k, cap(k)]))}</div>
      <div><h3>Length</h3>${seg('turns', [[50, 'Short'], [80, 'Normal'], [120, 'Long'], [0, 'Until one rules']])}</div>
      <div><h3>Pace</h3>${seg('pace', [['live', 'All at once'], ['slow', 'When we have time']])}
        <p class="muted small" style="margin:6px 2px 0">${pick.pace === 'live' ? 'Everybody plays now. After three minutes the others may let the computer take a turn.' : 'Take your turn when it suits you, over days. After a day the others may let the computer take a turn.'}</p></div>
      <p class="err bad" role="alert"></p>
      <div class="setup-actions"><button type="button" class="btn" data-back>Back</button><button type="button" class="btn primary big" data-go>Set the table</button></div>`;
    box.onclick = async (e) => {
      const s = e.target.closest('[data-seg] button');
      if (s) {
        const k = s.parentElement.dataset.seg;
        pick[k] = ['size', 'difficulty', 'pace'].includes(k) ? s.dataset.v : Number(s.dataset.v);
        if (k === 'seats' || k === 'rivals') {
          const n = pick.seats + Math.min(pick.rivals, 8 - pick.seats);
          pick.size = n <= 2 ? 'tiny' : n <= 3 ? 'small' : n <= 4 ? 'medium' : n <= 6 ? 'large' : 'huge';
        }
        make();
      } else if (e.target.closest('[data-back]')) front();
      else if (e.target.closest('[data-go]')) {
        e.target.closest('[data-go]').disabled = true;
        try {
          const r = await tables.make({ ...pick, name: myName() });
          const seat = { code: r.code, token: r.token, id: r.id };
          keepSeat(seat);
          table(seat, r);
        } catch (err) {
          fail(err);
          box.querySelector('[data-go]').disabled = false;
        }
      }
    };
  }

  /** Waiting round the table. */
  function table(seat, room) {
    gen++;
    const mine = gen;
    show('online');
    const link = `${location.origin}${location.pathname}?table=${seat.code}`;
    const draw = () => {
      const me = room.seats.findIndex((s) => s.id === seat.id);
      const taken = new Set(room.seats.map((s) => s.people));
      const chairs = room.seats.map((s) => `<div class="pl"><i class="dot" style="background:${PEOPLES[s.people].color}"></i><span><b>${esc(s.name)}${s.id === seat.id ? ' (you)' : ''}</b><small>${PEOPLES[s.people].name}</small></span></div>`);
      for (let k = room.seats.length; k < room.set.seats; k++) chairs.push('<div class="pl empty"><i class="dot"></i><span class="muted">An empty chair</span></div>');
      const full = room.seats.length >= room.set.seats;
      box.innerHTML = `
        <div class="code-box"><span class="muted">The table's code</span><b class="code">${seat.code}</b><button type="button" class="btn go" data-share>Invite friends</button></div>
        <div class="peoples-list">${chairs.join('')}</div>
        <p class="muted small" style="margin:0">${cap(room.set.size)} world · ${room.set.turns ? `${room.set.turns} turns` : 'until one rules'}${room.set.rivals ? ` · ${room.set.rivals} computer rival${room.set.rivals > 1 ? 's' : ''}` : ''}</p>
        <div><h3>Your people</h3><div class="seg people-seg">${PEOPLES.map((p, k) => `<button type="button" data-people="${k}" class="${k === room.seats[me]?.people ? 'on' : ''}" ${taken.has(k) && k !== room.seats[me]?.people ? 'disabled' : ''}>${p.name}</button>`).join('')}</div></div>
        <p class="err bad" role="alert"></p>
        ${me === 0 ? `<button type="button" class="btn primary big" data-start>${full ? 'Begin the game' : 'Begin, computers take the empty chairs'}</button>` : `<p class="muted">Waiting for ${esc(room.seats[0]?.name || 'the host')} to begin.</p>`}
        <button type="button" class="btn" data-leave>Leave the table</button>`;
    };
    draw();
    const tell = async (body) => {
      try {
        room = await tables.tell(seat.code, { token: seat.token, ...body });
        if (mine !== gen) return;
        if (room.started) await go();
        else draw();
      } catch (err) {
        fail(err);
      }
    };
    const go = async () => {
      gen++;
      sit(seat, await tables.look(seat.code));
    };
    box.onclick = async (e) => {
      const p = e.target.closest('[data-people]');
      if (p) await tell({ do: 'people', people: Number(p.dataset.people) });
      else if (e.target.closest('[data-start]')) await tell({ do: 'start' });
      else if (e.target.closest('[data-leave]')) {
        gen++;
        dropSeat(seat.code);
        tables.tell(seat.code, { do: 'leave', token: seat.token }).catch(() => {});
        front();
      } else if (e.target.closest('[data-share]')) {
        const b = e.target.closest('[data-share]');
        try {
          if (navigator.share) await navigator.share({ title: 'Hearth & Banner', text: `Join my table: ${seat.code}`, url: link });
          else {
            await navigator.clipboard.writeText(link);
            b.textContent = 'Link copied';
          }
        } catch (err) {
          if (err.name !== 'AbortError') fail(new Error(`Send them this link: ${link}`));
        }
      }
    };
    (async () => {
      while (mine === gen) {
        await new Promise((r) => setTimeout(r, document.hidden ? 8000 : 2500));
        if (mine !== gen) return;
        try {
          const next = await tables.look(seat.code);
          if (mine !== gen) return;
          const same = JSON.stringify(next.seats) === JSON.stringify(room.seats);
          room = next;
          if (room.started) {
            gen++;
            sit(seat, room);
          } else if (!same) draw();
        } catch (err) {
          if (mine !== gen) return;
          if (err.status === 404) {
            dropSeat(seat.code);
            note = 'The table was cleared away.';
            front();
          } else fail(err);
        }
      }
    })();
  }

  return { front, join: (code) => { front(code); if (seats().some((s) => s.code === code)) join(code).catch(fail); }, stop: () => gen++ };
}
