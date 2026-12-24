// Every unit kind in every age (?scale=4&color=%23d24a3c).
import { unitSprite } from '../render/units.js';

const q = new URLSearchParams(location.search);
const scale = Number(q.get('scale') || 4);
const color = q.get('color') || '#d24a3c';
const kinds = ['infantry', 'archer', 'cavalry', 'siege', 'ship', 'settler', 'boat'];
const cw = 32;
const ch = 28;
const cv = document.getElementById('c');
cv.width = (8 * cw + 70) * scale;
cv.height = kinds.length * ch * scale;
const g = cv.getContext('2d');
g.imageSmoothingEnabled = false;
g.scale(scale, scale);
kinds.forEach((k, r) => {
  g.fillStyle = r % 2 ? 'rgba(0,0,0,.06)' : 'rgba(255,255,255,.04)';
  g.fillRect(0, r * ch, cv.width, ch);
  g.fillStyle = '#fff';
  g.font = '6px monospace';
  g.fillText(k, 2, r * ch + 8);
  for (let a = 0; a < 8; a++) {
    const s = k === 'boat' ? unitSprite('infantry', a, color, 0, true) : unitSprite(k, a, color, 0);
    const x = 60 + a * cw + cw / 2;
    const y = r * ch + ch - 4;
    g.fillStyle = 'rgba(0,0,0,.18)';
    g.fillRect(x - 8, y - 2, 16, 3);
    g.drawImage(s.canvas, x - s.ax, y - s.ay);
  }
});
window.__done = true;
