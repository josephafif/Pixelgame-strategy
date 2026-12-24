// Paints map chunks (terrain, towns, trees) off the main thread and sends
// them back as bitmaps at full, half and quarter size.

import { Painter, paintJob } from './painter.js';

let painter = null;

self.addEventListener('message', (e) => {
  const m = e.data;
  if (m.t === 'world') painter = new Painter(m.world);
  else if (m.t === 'chunk') {
    const { out, transfer } = paintJob(painter, m);
    self.postMessage(out, transfer);
  }
});
