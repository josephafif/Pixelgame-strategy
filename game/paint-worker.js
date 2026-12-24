// The map's paint worker. It stands in the game's own folder because the
// installed game's service worker only answers for workers that start there:
// anywhere else, the map would stay blank without a network.
import '../art/paint-worker.js';
