// LongDrive — service worker (offline support).
//
// On first visit every core file is downloaded into a cache. After that
// the game loads from the cache, so it works with no connection.
//
// RELEASE RULE: whenever ANY file changes, bump CACHE_VERSION below,
// the version in js/config.js, and every ?v= in index.html (all must match).
// Phones only fetch new files when this file's contents change.
// New files must also be added to CORE_FILES.

const CACHE_VERSION = 'longdrive-v0.4.0';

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
  './js/core/audio.js',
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
  './js/ui/garage.js',
  './assets/garage/garage.json',
  './assets/garage/coupe.webp',
  './assets/garage/veloce.webp',
  './assets/garage/furia.webp',
  './assets/garage/atlas.webp',
  './assets/garage/kestrel.webp',
  './assets/vehicles/veloce.webp',
  './assets/vehicles/veloce-shadow.webp',
  './assets/vehicles/furia.webp',
  './assets/vehicles/furia-shadow.webp',
  './assets/vehicles/atlas.webp',
  './assets/vehicles/atlas-shadow.webp',
  './assets/vehicles/kestrel.webp',
  './assets/vehicles/kestrel-shadow.webp',
  './assets/fonts/saira-latin-800-italic.woff2',
  './assets/fonts/saira-latin-600-normal.woff2',
  './assets/vehicles/vehicles.json',
  './assets/vehicles/player.webp',
  './assets/vehicles/player-shadow.webp',
  './assets/vehicles/hatch.webp',
  './assets/vehicles/hatch-shadow.webp',
  './assets/vehicles/sedan.webp',
  './assets/vehicles/sedan-shadow.webp',
  './assets/vehicles/coupe.webp',
  './assets/vehicles/coupe-shadow.webp',
  './assets/vehicles/suv.webp',
  './assets/vehicles/suv-shadow.webp',
  './assets/vehicles/van.webp',
  './assets/vehicles/van-shadow.webp',
  './assets/vehicles/truck.webp',
  './assets/vehicles/truck-shadow.webp',
  './assets/audio/audio.json',
  './assets/audio/silence.mp3',
  './assets/audio/engine-low.mp3',
  './assets/audio/engine-high.mp3',
  './assets/audio/wind.mp3',
  './assets/audio/pass-1.mp3',
  './assets/audio/pass-2.mp3',
  './assets/audio/pass-3.mp3',
  './assets/audio/near-1.mp3',
  './assets/audio/near-2.mp3',
  './assets/audio/crash.mp3',
  './assets/audio/ghost-on.mp3',
  './assets/audio/ghost-loop.mp3',
  './assets/audio/ghost-off.mp3',
  './assets/audio/ghost-charge.mp3',
  './assets/audio/energy-1.mp3',
  './assets/audio/energy-2.mp3',
  './assets/audio/energy-3.mp3',
  './assets/audio/ui-tap.mp3',
  './assets/audio/ui-start.mp3',
  './assets/audio/game-over.mp3',
  './assets/audio/music.mp3',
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

// Install: download every core file into the new cache. Six at a time, each
// retried up to three times, so a flaky connection (or a busy server) can't
// make the whole install fail. If any file still fails, the install fails
// and the current version simply stays in charge until the next launch.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function addWithRetry(cache, url) {
  for (let attempt = 1; ; attempt++) {
    try {
      // cache:'reload' bypasses the browser's HTTP cache so we store fresh copies.
      await cache.add(new Request(url, { cache: 'reload' }));
      return;
    } catch (err) {
      if (attempt >= 3) throw err;
      await sleep(250 * attempt);
    }
  }
}
async function precache() {
  const cache = await caches.open(CACHE_VERSION);
  const queue = CORE_FILES.slice();
  const worker = async () => {
    while (queue.length) await addWithRetry(cache, queue.shift());
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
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
