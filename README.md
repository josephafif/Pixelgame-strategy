# Hearth & Banner

A turn-based strategy game in the browser. Lead a people from the first fires
of the Stone Age to the modern world: grow towns that you can watch change from
huts to high-rises, choose what your people learn, and outwit your rivals.

- Play alone against the computer, round one screen, or online with friends.
- Eight peoples, eight ages, six kinds of unit and eight wonders on worlds of
  five sizes.
- Works on phones and computers, and can be installed as an app that also runs
  without a network.

## Play

```sh
npm install
npm start          # http://localhost:8080/
```

Online tables work straight away: **Play with friends**, set a table, and send
the link or the five-letter code.

### Controls

| | Touch | Mouse and keys |
|---|---|---|
| Move the map | Drag | Drag, arrow keys |
| Zoom | Pinch | Wheel, `+` `-` |
| Choose a unit, city or tile | Tap | Click |
| Move or attack | Tap a lit tile | Click a lit tile |
| Next unit | ⟳ | `N` |
| Knowledge | 📜 | `T` |
| End the turn | End turn | `Enter` |

## Put it on the web

`netlify.toml` has everything Netlify needs: `node tools/build-static.mjs`
writes the site to `dist/`, and `netlify/functions/rooms.mjs` answers the online
tables, stored in Netlify Blobs. On any other host, run `npm start`.

## Work on it

```sh
npm test                               # rules, worlds, online tables
npm run lint
npm run simulate -- 3 medium 4 80      # the computer plays itself: seed, size, peoples, turns
node tools/hb-shot.mjs out.png --q "auto=1&seed=3" --touch --w 390 --h 844
node tools/online-check.mjs            # two browsers at one online table
npm run build && node tools/app-check.mjs   # the installed game, without a network
```

The browser tools need Playwright. `game/debug/units.html` and
`game/debug/buildings.html` show all the pictures of units and buildings.
[docs/DESIGN.md](docs/DESIGN.md) explains how it is put together.
