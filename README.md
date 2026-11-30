# DRIVE

A premium three-lane arcade racer by **TAMANY.TECH**.
HTML5 · CSS3 · vanilla JavaScript. No frameworks, no build step, no backend.

**Status:** Stage 1 (technical foundation). No gameplay yet.

## Run locally

ES modules don't load from a double-clicked file, so serve the folder:

```powershell
cd drive-game
python -m http.server 8000
```

Open <http://localhost:8000/?debug=1>.

- On localhost the service worker is **off**, so your edits always show. Add `&sw=1` to test it.
- To test on an iPhone on the same Wi-Fi, open `http://<PC-IP>:8000/?debug=1`. Offline mode only works over HTTPS, so test it on GitHub Pages.

## Debug mode

Add `?debug=1` to any URL. You get:

- **Live stats:** FPS, frame time, state, screen size, safe areas, input, buffer, latency, storage and service worker status.
- **A test harness:** a plain lane marker that follows swipes and arrow keys, plus a lime ticker that should glide smoothly. This is not game art.
- **Taps:** start a run, end it (a simulated crash that saves a score), then restart.

## Controls

| Device | Steer | Start / restart | Pause |
|---|---|---|---|
| Touch | Swipe left / right (one swipe = one lane) | Tap | Automatic when the app is hidden |
| Keyboard | ← → or A / D | Space / Enter | Esc / P |

## Releasing

1. Bump `CACHE_VERSION` in `sw.js` and `version` in `js/config.js`.
2. If you added a file, add it to `CORE_FILES` in `sw.js`.
3. Commit and push to `main`. GitHub Pages redeploys automatically.

## Structure

```
index.html              entry page
manifest.webmanifest    Home Screen / PWA metadata
sw.js                   offline cache
css/main.css            layout, safe areas, gesture blocking
js/main.js              boot + wiring
js/config.js            all tunable numbers
js/core/loop.js         fixed-timestep loop
js/core/renderer.js     sharp, auto-resizing canvas
js/core/state.js        game state machine
js/core/input.js        swipe + keyboard → intentions
js/core/storage.js      versioned local save
js/core/debug.js        ?debug=1 overlay + harness
assets/icons/           placeholder app icons
```
