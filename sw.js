// LongDrive — service worker (offline support).
//
// On first visit every core file is downloaded into a cache. After that
// the game loads from the cache, so it works with no connection.
//
// RELEASE RULE: whenever ANY file changes, bump CACHE_VERSION below,
// the version in js/config.js, and every ?v= in index.html (all must match).
// Phones only fetch new files when this file's contents change.
// New files must also be added to CORE_FILES.

const CACHE_VERSION = 'longdrive-v0.6.0';
// Songs live in their own cache so a game release doesn't re-download ~10 MB
// of music. Bump MUSIC_CACHE only when a song file changes.
const MUSIC_CACHE = 'longdrive-music-m1';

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
  './js/core/music.js',
  './js/core/handle-rules.js',
  './js/core/identity.js',
  './js/core/haptics.js',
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
  './js/ui/welcome.js',
  './js/ui/install.js',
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
  './assets/audio/crash-body1.mp3',
  './assets/audio/crash-body2.mp3',
  './assets/audio/crash-body3.mp3',
  './assets/audio/crash-body4.mp3',
  './assets/audio/crash-body5.mp3',
  './assets/audio/crash-glass1.mp3',
  './assets/audio/crash-glass2.mp3',
  './assets/audio/crash-glass3.mp3',
  './assets/audio/crash-glass4.mp3',
  './assets/audio/crash-glass5.mp3',
  './assets/audio/crash-metal1.mp3',
  './assets/audio/crash-metal2.mp3',
  './assets/audio/crash-metal3.mp3',
  './assets/audio/crash-metal4.mp3',
  './assets/audio/crash-metal5.mp3',
  './assets/audio/crash-plate1.mp3',
  './assets/audio/crash-plate2.mp3',
  './assets/audio/crash-plate3.mp3',
  './assets/audio/crash-plate4.mp3',
  './assets/audio/crash-plate5.mp3',
  './assets/audio/energy1.mp3',
  './assets/audio/energy2.mp3',
  './assets/audio/engine-high.mp3',
  './assets/audio/engine-low.mp3',
  './assets/audio/game-over.mp3',
  './assets/audio/ghost-charge.mp3',
  './assets/audio/ghost-full.mp3',
  './assets/audio/ghost-loop.mp3',
  './assets/audio/ghost-off1.mp3',
  './assets/audio/ghost-off2.mp3',
  './assets/audio/ghost-on1.mp3',
  './assets/audio/ghost-on2.mp3',
  './assets/audio/ghost-on3.mp3',
  './assets/audio/ghost-release.mp3',
  './assets/audio/lane1.mp3',
  './assets/audio/lane2.mp3',
  './assets/audio/lane3.mp3',
  './assets/audio/lane4.mp3',
  './assets/audio/lane5.mp3',
  './assets/audio/near1.mp3',
  './assets/audio/near2.mp3',
  './assets/audio/near3.mp3',
  './assets/audio/near4.mp3',
  './assets/audio/pass1.mp3',
  './assets/audio/pass2.mp3',
  './assets/audio/pass3.mp3',
  './assets/audio/record.mp3',
  './assets/audio/ui-back1.mp3',
  './assets/audio/ui-back2.mp3',
  './assets/audio/ui-back3.mp3',
  './assets/audio/ui-close.mp3',
  './assets/audio/ui-nav1.mp3',
  './assets/audio/ui-nav2.mp3',
  './assets/audio/ui-nav3.mp3',
  './assets/audio/ui-open.mp3',
  './assets/audio/ui-pause.mp3',
  './assets/audio/ui-resume.mp3',
  './assets/audio/ui-select1.mp3',
  './assets/audio/ui-select2.mp3',
  './assets/audio/ui-select3.mp3',
  './assets/audio/ui-skip.mp3',
  './assets/audio/ui-start.mp3',
  './assets/audio/ui-toggle1.mp3',
  './assets/audio/ui-toggle2.mp3',
  './assets/audio/unlock.mp3',
  './assets/audio/wind.mp3',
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
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('longdrive-') && k !== CACHE_VERSION && k !== MUSIC_CACHE).map((k) => caches.delete(k))))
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
  if (url.pathname.includes('/assets/music/')) {
    event.respondWith(musicResponse(req, url));
    return;
  }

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

// ---- Songs (not precached: the game must be playable before any music
// arrives). The first time a song is needed its file is fetched whole into
// MUSIC_CACHE — one song at a time, only when it is about to play — and from
// then on it plays from the cache, also offline. Media players ask for byte
// ranges (Safari insists on them), so ranges are answered from the cached copy.
const musicInFlight = new Map();
function fetchSong(key) {
  if (!musicInFlight.has(key)) {
    const job = (async () => {
      const cache = await caches.open(MUSIC_CACHE);
      const res = await fetch(key, { cache: 'no-store' });
      if (!res.ok || res.status !== 200) throw new Error('song ' + res.status);
      await cache.put(key, res.clone());
      return res;
    })();
    musicInFlight.set(key, job);
    job.then(() => musicInFlight.delete(key), () => musicInFlight.delete(key));
  }
  return musicInFlight.get(key);
}
async function musicResponse(req, url) {
  const key = url.origin + url.pathname; // ignore ?v=
  let hit = await caches.match(key, { cacheName: MUSIC_CACHE });
  if (!hit) {
    try {
      await fetchSong(key);
      hit = await caches.match(key, { cacheName: MUSIC_CACHE });
    } catch (_) {
      return fetch(req).catch(() => Response.error()); // offline and not cached yet
    }
    if (!hit) return fetch(req);
  }
  const blob = await hit.blob();
  const type = hit.headers.get('Content-Type') || 'audio/mp4';
  const size = blob.size;
  const range = req.headers.get('range');
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) {
    return new Response(blob, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } });
  }
  let start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  let end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
    },
  });
}
