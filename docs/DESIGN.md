# Hearth & Banner: how it is made

A turn-based strategy game. Every people starts with one hut and one unit in
the Stone Age. Towns grow by working their land, knowledge is bought with
coins, and enough knowledge opens the next age. The game is won by standing
first in glory after the last turn, or by being the last people left.

## What the game wants

- **Every tap decides something.** Few units, few numbers, exact previews: a
  battle always goes as its preview said.
- **You see it on the map.** Towns, fields, mines, walls and wonders are drawn
  as they are, in the style of their age. There is no fog of war.
- **Land comes from towns.** Borders follow cities as they grow. Soldiers take
  cities, not grass.
- **Armies cost.** A city trains one unit a turn, units get dearer with every
  age, and those beyond the free ones cost upkeep.
- **Short turns.** A game of 80 turns fits an evening, alone or together.

## The folders

| Folder | What is there |
|---|---|
| `engine/game/` | The rules. No screen, no clock, no `Math.random` |
| `engine/world/`, `engine/core/` | The world generator, random numbers, noise, heap |
| `art/` | Everything that draws the world: ground, trees, rocks, buildings, people, the chunk painter |
| `game/` | The page: map view, towns' layout, unit pictures, panels, sound, online seat |
| `server/` | The pages and the online tables for `npm start`; `rooms.js` is shared with Netlify |
| `netlify/functions/` | The online tables on Netlify |
| `tools/` | Self-play, pictures, checks in a real browser, the static build |
| `tests/` | Tests of the rules, the world and the tables |

## The engine

`Game` (`engine/game/game.js`) holds the whole state. A command such as
`move`, `buyUnit` or `endTurn` either throws a `GameError` with a sentence for
the player, or changes the state and returns a list of events. The screen
shows events; it never changes the game any other way. `COMMANDS` lists what a
player may ask for, and `run([name, ...args])` is the only door for commands
that come from outside.

Costs and yields are in `defs.js`, movement in `path.js`, battles in
`combat.js`, the map in `map.js`, and the computer's play in `ai.js`. The
computer uses the same commands as a person. `aiSteps` yields after each
action so that the screen can show it.

**The same everywhere.** The same seed and the same commands give the same
game in every browser. That is why the engine uses its own random numbers and
only arithmetic that is exact everywhere (`expNeg` instead of `Math.exp`, no
`Math.hypot`). Keep it so: online play depends on it. `hash()` gives a
fingerprint of the state to compare two copies.

## Online play

A table keeps who sits where, the game's options, and a **log** of what the
players did. The server runs no game. Each browser plays the log
(`engine/game/replay.js`) and arrives at the same world; the computer's turns
follow from the state and are never sent.

- A seat has a secret token, kept on the device. The server writes who played
  each entry, and an entry from someone whose turn it is not changes nothing.
- Entries are appended at a known position. If the table has moved on, the
  browser reads the log again, plays it, and hands in what was missing.
- `endTurn` carries the state's hash. A copy that differs is rebuilt from the
  log.
- If somebody is away for longer than the table's pace (three minutes or a
  day), the others may let the computer play that one turn. Somebody who gives
  up their people is replaced by the computer for good.
- Browsers ask for news every two seconds at first, and more seldom the longer
  nothing happens.
- On Netlify the tables live in Netlify Blobs; with `npm start` they are files
  in `saves/`. Tables untouched for 45 days are cleared away.

The log is trusted as far as the rules go: nobody can make a move that is not
allowed. The whole state is on every device, which costs nothing here, since
there is no fog of war.

## The picture

The ground, towns and trees are painted once per chunk of 32 × 32 half-tiles
by workers (`art/paint-pool.js`, `art/painter.js`) and kept as bitmaps in three
sizes. `game/render/towns.js` decides where each house, field, road and wall
stands; `art/buildings.js` draws them for eight ages and five climates.
Borders, units, boats and battles are drawn over that each frame
(`game/render/view.js`). When nothing moves, the map is drawn 30 times a
second to spare the battery.

`game/paint-worker.js` must stay in the game's own folder: the service worker
of the installed game only answers for workers that start there.

## The installed game

`game/sw.js` stores every file listed in `precache.json` (made by the build or
the server), asks the network first and falls back to what is stored. Only
online tables need a network. The first version of the site lived under
`/client/`; that address leads to the game, and `server/retired-sw.js` clears
what the old version stored.
