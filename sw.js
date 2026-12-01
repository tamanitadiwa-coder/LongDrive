// LongDrive — service worker (offline support).
//
// On first visit every core file is downloaded into a cache. After that
// the game loads from the cache, so it works with no connection.
//
// RELEASE RULE: whenever ANY file changes, bump CACHE_VERSION below,
// the version in js/config.js, and every ?v= in index.html (all must match).
// Phones only fetch new files when this file's contents change.
// New files must also be added to CORE_FILES.

const CACHE_VERSION = 'longdrive-v0.2.6';

const CORE_FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/main.css',
  './js/main.js',
  './js/config.js',
  './js/core/loop.js',
  './js/core/renderer.js',
  './js/core/state.js',
  './js/core/input.js',
  './js/core/storage.js',
  './js/core/debug.js',
  './js/core/gamepad.js',
  './js/game/rng.js',
  './js/game/view.js',
  './js/game/assets.js',
  './js/game/road.js',
  './js/game/environment.js',
  './js/game/fairness.js',
  './js/game/traffic.js',
  './js/game/player.js',
  './js/game/scoring.js',
  './js/game/progression.js',
  './js/game/game.js',
  './js/ui/hud.js',
  './assets/fonts/saira-latin-800-italic.woff2',
  './assets/fonts/saira-latin-600-normal.woff2',
  './assets/vehicles/player.svg',
  './assets/vehicles/hatch.svg',
  './assets/vehicles/sedan.svg',
  './assets/vehicles/coupe.svg',
  './assets/vehicles/suv.svg',
  './assets/vehicles/van.svg',
  './assets/vehicles/truck.svg',
  './assets/scenery/palm-a.svg',
  './assets/scenery/palm-b.svg',
  './assets/scenery/rock-a.svg',
  './assets/scenery/rock-b.svg',
  './assets/scenery/bush-a.svg',
  './assets/scenery/tree-a.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      // cache:'reload' bypasses the browser's HTTP cache so we store fresh copies.
      .then((cache) => cache.addAll(CORE_FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('longdrive-') && k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache first, network as fallback. Query strings (e.g. ?debug=1) are
// ignored when matching, so debug mode also works offline.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).catch(() => {
        // Offline and not cached: for page loads, fall back to the game.
        if (req.mode === 'navigate') return caches.match('./index.html');
        return Response.error();
      });
    })
  );
});
