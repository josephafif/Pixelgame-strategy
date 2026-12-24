// Small synthesized sounds: no files, just a few shaped tones and puffs of
// noise. Silent until the player has touched the page, and easy to turn off.

let ctx = null;
let out = null;
let on = true;
let noise = null;

try {
  on = window.localStorage.getItem('hb-sound') !== '0';
} catch {
  // private window
}

export const soundOn = () => on;
export function setSound(v) {
  on = v;
  try {
    window.localStorage.setItem('hb-sound', v ? '1' : '0');
  } catch {
    // not remembered
  }
}

function ready() {
  if (!on || !navigator.userActivation?.hasBeenActive) return false;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    out = ctx.createGain();
    out.gain.value = 0.22;
    out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return true;
}

function tone(freq, at, len, { type = 'triangle', vol = 0.5, to = 0 } = {}) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + len + 0.02);
}

function puff(at, len, freq, vol = 0.5) {
  const t = ctx.currentTime + at;
  const s = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  s.buffer = noise;
  f.type = 'lowpass';
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.2), t + len);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 0.4);
  s.stop(t + len + 0.02);
}

const SOUNDS = {
  tap: () => tone(520, 0, 0.05, { vol: 0.16 }),
  move: () => {
    puff(0, 0.07, 700, 0.3);
    puff(0.14, 0.07, 600, 0.24);
  },
  hit: () => {
    puff(0, 0.16, 2400, 0.7);
    tone(150, 0, 0.16, { type: 'square', vol: 0.22, to: 60 });
  },
  shot: () => {
    puff(0, 0.1, 3600, 0.3);
    puff(0.24, 0.16, 1600, 0.6);
  },
  gun: () => {
    puff(0, 0.24, 5200, 0.9);
    tone(90, 0, 0.22, { type: 'square', vol: 0.3, to: 40 });
  },
  coin: () => {
    tone(1180, 0, 0.09, { vol: 0.2 });
    tone(1570, 0.06, 0.16, { vol: 0.2 });
  },
  build: () => {
    for (let k = 0; k < 3; k++) {
      puff(k * 0.12, 0.05, 1900, 0.45);
      tone(300 + k * 30, k * 0.12, 0.06, { vol: 0.2 });
    }
  },
  learn: () => [523, 659, 784].forEach((f, k) => tone(f, k * 0.08, 0.28, { vol: 0.25 })),
  grow: () => [392, 523, 659].forEach((f, k) => tone(f, k * 0.09, 0.3, { vol: 0.24 })),
  take: () => [392, 523, 659, 784].forEach((f, k) => tone(f, k * 0.11, 0.34, { type: 'sawtooth', vol: 0.13 })),
  age: () => {
    [262, 330, 392, 523].forEach((f, k) => tone(f, k * 0.14, 0.7, { vol: 0.24 }));
    [523, 659, 784].forEach((f) => tone(f, 0.58, 1.1, { vol: 0.16 }));
  },
  war: () => {
    tone(196, 0, 0.5, { type: 'sawtooth', vol: 0.2 });
    tone(185, 0.28, 0.8, { type: 'sawtooth', vol: 0.2 });
    puff(0, 0.4, 300, 0.7);
    puff(0.28, 0.5, 300, 0.7);
  },
  turn: () => {
    tone(330, 0, 0.3, { vol: 0.18 });
    tone(494, 0.12, 0.5, { vol: 0.18 });
  },
};

export function play(name) {
  if (ready()) SOUNDS[name]?.();
}

/** The sound of a batch of game events (the most telling one, and battle noise). */
export function playEvents(events, me) {
  if (!events?.length || !ready()) return;
  const has = (t) => events.some((e) => e.t === t);
  if (events.some((e) => e.t === 'age' && e.pid === me)) return play('age');
  if (events.some((e) => e.t === 'war' && (e.a === me || e.b === me))) return play('war');
  if (events.some((e) => e.t === 'capture' && (e.to === me || e.from === me)) || has('wonder')) return play('take');
  const a = events.find((e) => e.t === 'attack');
  if (a) return play(a.far ? (a.age >= 5 ? 'gun' : 'shot') : a.age >= 5 ? 'gun' : 'hit');
  if (has('tech')) return play('learn');
  if (has('grow') || has('found') || has('reward') || has('peace')) return play('grow');
  if (has('build') || has('improving')) return play('build');
  if (has('spawn') || has('upgrade') || has('pillage')) return play('coin');
  if (has('move')) return play('move');
}
