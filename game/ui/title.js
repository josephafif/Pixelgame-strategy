// The title screen and the set-up of a new game.

import { PEOPLES, MAP_SIZES, DIFFICULTY } from '../../engine/game/defs.js';
import { unitSprite } from '../render/units.js';
import { howTo, openModal } from './dialogs.js';
import { setupLobby } from './lobby.js';

const $ = (id) => document.getElementById(id);
const SIZE_NAMES = { tiny: 'Tiny', small: 'Small', medium: 'Medium', large: 'Large', huge: 'Huge' };
const LENGTHS = [[50, 'Short'], [80, 'Normal'], [120, 'Long'], [0, 'Until one rules']];

const pick = { people: 0, size: 'small', rivals: 2, humans: 1, difficulty: 'normal', turns: 80 };

export function setupTitle(app) {
  const show = (which) => {
    for (const id of ['home', 'setup', 'online']) $(id).hidden = id !== which;
    $('screen').scrollTop = 0;
  };
  const home = () => {
    show('home');
    lobby?.stop();
    $('btn-continue').hidden = !app.savedGame();
  };
  app.home = () => {
    $('ui').hidden = true;
    $('screen').hidden = false;
    home();
    app.backdrop();
  };
  let lobby = null;
  home();
  lobby = setupLobby({ show, back: home, sit: app.sit });
  app.invited = lobby.join;
  $('btn-online').addEventListener('click', () => lobby.front());
  $('btn-continue').addEventListener('click', () => {
    const text = app.savedGame();
    try {
      app.resume(text);
    } catch (e) {
      openModal(`<h2>The saved game cannot be opened</h2><p>${e.message}</p><div class="row"><button class="btn" data-m="close">Back</button></div>`);
    }
  });
  $('btn-new').addEventListener('click', () => {
    show('setup');
    form(app);
  });
  $('btn-how').addEventListener('click', () => howTo());
  let prompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
    $('btn-install').hidden = false;
  });
  $('btn-install').addEventListener('click', async () => {
    await prompt?.prompt();
    $('btn-install').hidden = true;
  });
}

function seg(name, options, current) {
  return `<div class="seg" data-seg="${name}">${options.map(([v, label]) => `<button type="button" data-v="${v}" class="${String(v) === String(current) ? 'on' : ''}">${label}</button>`).join('')}</div>`;
}

function form(app) {
  const f = $('setup');
  const max = PEOPLES.length;
  const rivals = Math.min(pick.rivals, max - pick.humans);
  pick.rivals = rivals;
  const counts = [];
  for (let k = pick.humans > 1 ? 0 : 1; k <= Math.min(7, max - pick.humans); k++) counts.push([k, k]);
  f.innerHTML = `
    <div><h3>Your people</h3><div class="peoples">${PEOPLES.map((p, k) => `<button type="button" class="people${k === pick.people ? ' on' : ''}" data-people="${k}"><canvas width="26" height="26" data-c="${p.color}"></canvas>${p.name}</button>`).join('')}</div>
      <p class="muted small" style="margin:6px 2px 0">${PEOPLES[pick.people].text}</p></div>
    <div><h3>Players at this screen</h3>${seg('humans', [[1, 'Just me'], [2, 'Two'], [3, 'Three'], [4, 'Four']], pick.humans)}</div>
    <div><h3>Computer rivals</h3>${seg('rivals', counts, rivals)}</div>
    <div><h3>How clever are they?</h3>${seg('difficulty', Object.entries(DIFFICULTY).map(([k, d]) => [k, d.name]), pick.difficulty)}</div>
    <div><h3>World</h3>${seg('size', Object.keys(MAP_SIZES).map((k) => [k, SIZE_NAMES[k]]), pick.size)}</div>
    <div><h3>Length</h3>${seg('turns', LENGTHS, pick.turns)}</div>
    <div class="setup-actions"><button type="button" class="btn" data-back>Back</button><button type="submit" class="btn primary big">Light the first fire</button></div>`;
  for (const c of f.querySelectorAll('canvas[data-c]')) {
    const g = c.getContext('2d');
    const s = unitSprite('infantry', 3, c.dataset.c);
    g.imageSmoothingEnabled = false;
    g.drawImage(s.canvas, 13 - s.ax, 24 - s.ay);
  }
  f.onclick = (e) => {
    const p = e.target.closest('[data-people]');
    const s = e.target.closest('[data-seg] button');
    if (p) pick.people = Number(p.dataset.people);
    else if (s) {
      const k = s.parentElement.dataset.seg;
      pick[k] = k === 'size' || k === 'difficulty' ? s.dataset.v : Number(s.dataset.v);
      // A bigger world for a fuller table.
      if (k === 'rivals' || k === 'humans') {
        const n = pick.rivals + pick.humans;
        pick.size = n <= 2 ? 'tiny' : n <= 3 ? 'small' : n <= 4 ? 'medium' : n <= 6 ? 'large' : 'huge';
      }
    } else if (e.target.closest('[data-back]')) {
      app.home();
      return;
    } else return;
    form(app);
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const order = [pick.people, ...PEOPLES.map((_, k) => k).filter((k) => k !== pick.people)];
    const players = [];
    for (let k = 0; k < pick.humans + pick.rivals; k++) players.push({ people: order[k], ai: k >= pick.humans, difficulty: pick.difficulty });
    if (players.length < 2) players.push({ people: order[players.length], ai: true, difficulty: pick.difficulty });
    app.start({ seed: 1 + Math.floor(Math.random() * 999999), size: pick.size, turns: pick.turns, players });
  };
}
