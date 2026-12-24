// Town buildings at the small footprints the game uses, in every age.
import { buildingSprite } from '../../civ/render/buildings.js';

const q = new URLSearchParams(location.search);
const scale = Number(q.get('scale') || 3);
const climate = q.get('climate') || 'temperate';
const list = [
  ['hut', 1, 1], ['house', 1, 1], ['rowhouse', 1, 2], ['house', 2, 2], ['apartment', 2, 2], ['palace', 2, 2], ['temple', 2, 2], ['market', 2, 2],
  ['granary', 2, 1], ['barracks', 2, 1], ['university', 2, 2], ['harbor', 2, 1], ['workshop', 2, 2], ['windmill', 1, 1], ['bank', 2, 2],
  ['factory', 2, 2], ['station', 3, 2], ['office', 1, 1], ['amphitheater', 3, 3], ['monument', 2, 2], ['lumbercamp', 2, 2], ['mine', 2, 1], ['well', 1, 1], ['tower', 1, 1],
];
const eras = [0, 1, 2, 3, 4, 5, 6, 7];
const cw = 36;
const ch = 52;
const cv = document.getElementById('c');
cv.width = (list.length * cw + 10) * scale;
cv.height = eras.length * ch * scale;
const g = cv.getContext('2d');
g.imageSmoothingEnabled = false;
g.scale(scale, scale);
eras.forEach((era, r) => {
  list.forEach(([kind, w, d], k) => {
    const s = buildingSprite({ kind, w, d, era, climate, v: k + r, color: '#d24a3c' });
    if (!s) return;
    const ox = 6 + k * cw;
    const oy = r * ch + ch - 4 - d * 8;
    g.fillStyle = 'rgba(160,130,90,.35)';
    g.fillRect(ox, oy, w * 8, d * 8);
    if (s.shadow) {
      g.globalAlpha = 0.34;
      g.drawImage(s.shadow.canvas, ox - s.shadow.ox, oy - s.shadow.oy);
      g.globalAlpha = 1;
    }
    g.drawImage(s.canvas, ox - s.ox, oy - s.oy);
  });
});
window.__done = true;
