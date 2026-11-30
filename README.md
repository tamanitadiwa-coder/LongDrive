# LongDrive

A premium three-lane arcade racer by **TAMANY.TECH**.
HTML5 · CSS3 · vanilla JavaScript. No frameworks, no build step, no backend.

**Status:** Stage 1 (technical foundation). No road, vehicles or gameplay yet.
The normal URL shows a temporary "Foundation build" notice with a button to the debug view.
If the game ever fails to start, the error is printed on screen. That's the only way to see errors on an iPhone without a Mac.

- Live: <https://tamanitadiwa-coder.github.io/LongDrive/>
- Debug: <https://tamanitadiwa-coder.github.io/LongDrive/?debug=1>

## Deployment (GitHub Pages)

Go to **Settings → Pages → Build and deployment**:

- **Source:** Deploy from a branch
- **Branch:** `main`
- **Folder:** `/ (root)`

Every path in the project is relative, so it works under the `/LongDrive/` sub-path. `.nojekyll` tells Pages to serve the files exactly as they are.

## Run locally

ES modules don't load from a double-clicked file, so serve the folder:

```powershell
cd LongDrive
python -m http.server 8000
```

Open <http://localhost:8000/?debug=1>.

- On localhost the service worker is **off**, so your edits always show. Add `&sw=1` to test it.
- To test on an iPhone on the same Wi-Fi, open `http://<PC-IP>:8000/?debug=1`. Offline mode only works over HTTPS, so test it on GitHub Pages.

## Debug mode (`?debug=1`)

- **Overlay:** FPS, state, screen size, safe areas, swipe counts, latency, visibility/auto-pause, online and offline-cache status, storage.
- **Canvas aids:**
  - an edge frame (does the canvas fit?)
  - a dashed safe-area box
  - a direction flash per input (one gesture = one flash)
  - a lime smoothness ticker
- **Taps:** start a test run, end it (this saves a placeholder score to test storage), then start again.

The debug tools are test aids only. They are not game graphics.

## Controls

| Device | Steer | Start / restart / resume | Pause |
|---|---|---|---|
| Touch | Swipe left / right (one swipe = one input) | Tap | Automatic when the app is hidden |
| Keyboard | ← → or A / D | Space / Enter | Esc / P |

## Releasing

1. Bump the version in **three places**, all to the same number:
   - `version` in `js/config.js`
   - `CACHE_VERSION` in `sw.js`
   - every `?v=` in `index.html` (the stylesheet link, the import map, and `expected` in the loader)

   This stops phones from mixing a new page with old cached code. If they don't match, the page shows a "Version mismatch" message.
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
js/core/debug.js        ?debug=1 overlay + test aids
assets/icons/           placeholder app icons
```
