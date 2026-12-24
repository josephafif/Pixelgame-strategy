// The dialog box, and the page that explains the game.

const $ = (id) => document.getElementById(id);

/** Show a dialog. `on(key, element)` gets data-m clicks; 'close' closes. Resolves with the key that closed it. */
export function openModal(html, { on = null, wide = false, sticky = false } = {}) {
  const back = $('modal-back');
  const box = $('modal');
  box.className = `glass${wide ? ' wide' : ''}`;
  box.innerHTML = html;
  box.scrollTop = 0;
  back.hidden = false;
  back.dataset.sticky = sticky ? '1' : '';
  return new Promise((resolve) => {
    const done = (k) => {
      back.hidden = true;
      box.onclick = null;
      back.onclick = null;
      closeCurrent = null;
      resolve(k);
    };
    closeCurrent = () => {
      if (!sticky) done('close');
    };
    box.onclick = async (e) => {
      const b = e.target.closest('[data-m]');
      if (!b || b.disabled) return;
      const k = b.dataset.m;
      if (k === 'close' || !on) done(k);
      else if ((await on(k, b, box)) !== false) done(k);
    };
    back.onclick = (e) => {
      if (e.target === back && !sticky) done('close');
    };
  });
}

let closeCurrent = null;
export function closeModal() {
  closeCurrent?.();
}

export function howTo() {
  return openModal(`<div class="top"><h2>How to play</h2><button class="x" data-m="close" aria-label="Close">✕</button></div>
    <p>You lead one people from the Stone Age to the modern world. Take turns with your rivals: win by having the most <b class="gold">glory</b> when time runs out, or by being the last people standing.</p>
    <p><b class="gold">Coins</b> pay for everything: soldiers, buildings, knowledge and work on the land. Your cities pay you every turn, more as they grow.</p>
    <p><b class="gold">Grow.</b> Tap a tile inside your borders to send villagers to farm, fell timber, mine or fish. Farms feed growth; mines, timber and fish bring coins. A city works one tile for each of its size, and two more. When it grows you choose a gift for it, and its borders widen.</p>
    <p><b class="gold">Expand.</b> March a unit into a neutral village and leave it there until your next turn: the village joins you. Settlers found new cities on free land.</p>
    <p><b class="gold">Learn.</b> Three pieces of knowledge from an age carry your people into the next: stronger soldiers, new buildings, a new look for your towns.</p>
    <p><b class="gold">Fight.</b> Tap your unit, then a lit tile to move or a marked enemy to strike. The numbers over an enemy show exactly what the blow will do and what you will take in return. Forests, hills, cities and walls protect whoever stands in them; a unit that rests heals and digs in. Archers and siege engines strike from two tiles away. Three victories make a veteran.</p>
    <p><b class="gold">Peace and war.</b> Peoples start at peace, and closed borders keep armies out. Tap your people's name at the top to declare war or offer peace.</p>
    <p class="muted small">Drag to look around, pinch or scroll to zoom. Enter ends the turn, N finds the next unit, T opens knowledge.</p>
    <div class="row"><button class="btn go" data-m="close">Good</button></div>`);
}
