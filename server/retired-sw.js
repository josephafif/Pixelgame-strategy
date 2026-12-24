// Served at /client/sw.js, where the first version of this site installed
// its service worker. It clears that version's stored files and signs off,
// so nobody is left with the old game.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      await caches.delete('realmwright-v1');
      await self.registration.unregister();
    })(),
  );
});
