# LongDrive

A premium three-lane arcade racer by **TAMANY.TECH**.
HTML5 · CSS3 · vanilla JavaScript. No frameworks, no build step, no backend.

**Status:** Stage 2.2: controller support (v0.2.2).

- Live: <https://tamanitadiwa-coder.github.io/LongDrive/>
- Debug: <https://tamanitadiwa-coder.github.io/LongDrive/?debug=1>

## The game

Three lanes, endless traffic. Swipe to change lanes, survive as long as you can.

- **Score:** 1 point per metre, plus near-miss bonuses.
- **Near miss:** dodge a car at the last moment, or squeeze past one with almost no gap, to earn 50 × (combo + 1).
- **Combo:** chain near misses within 3.6 s to raise it.
- **Difficulty:** speed rises from 108 to about 209 km/h, and traffic gets denser with more side-by-side pairs.
- **Fairness:** every new car is checked before it appears, so the player always has a reachable free lane. Collision boxes are slightly smaller than the cars.
- **Scenery:** the route blends through coast, cliffs, forest and bridge zones. Everything is anchored to real road distance, so nothing loops.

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

The overlay shows:

- fps, frame time and work time per frame
- pixel density and safe areas
- speed, distance, score and combo
- cars, spawns and fairness rejections
- the current zone
- input latency, visibility/auto-pause, offline cache and storage

Optional flags:

- `&hitbox=1` outlines the collision boxes.
- `&seed=123` replays the same traffic every run.

## Controls

| Device | Steer | Start / restart / resume | Pause |
|---|---|---|---|
| Touch | Swipe left / right (one swipe = one lane) | Tap (start), Restart button (after a crash) | Pause button, or automatic when the app is hidden |
| Keyboard | ← → or A / D | Space / Enter | Esc / P |
| Controller (e.g. PS4 DualShock 4) | D-pad ← → or left stick | ✕ (Cross) | OPTIONS |

**Controller notes**

- **What counts as one lane:** one press, or one push of the stick past 60%. Holding never repeats. The stick must return inside 32% before it counts again, so drift and jitter are ignored.
- **Disconnecting mid-run** pauses the game.
- **The controller is optional;** touch always works.
- **iPhone:** the browser may only see a Bluetooth controller after its first button press. A controller works in Safari; inside a Home Screen app it may not be exposed, depending on the iOS version. The debug overlay (`?debug=1`) shows what the browser reports.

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
js/core/debug.js        ?debug=1 overlay
js/core/gamepad.js      game controller input (Gamepad API)
js/game/game.js         game controller: update, collisions, near misses, drawing
js/game/view.js         camera / perspective projection
js/game/road.js         asphalt, markings, lime edge lines
js/game/environment.js  zones, ground, sea, rails, scenery
js/game/traffic.js      spawning and movement
js/game/fairness.js     "is there always a way through?" check
js/game/player.js       lane changes, tilt, edge bump
js/game/scoring.js      distance, near misses, combos
js/game/assets.js       SVG art → ready-to-draw images
js/game/rng.js          seeded random numbers
js/ui/hud.js            HUD, start / pause / game-over screens
assets/vehicles/        original vehicle art (SVG): layered paint, glass, lights, wheels, rear face
assets/scenery/         palms, rocks, bushes, trees (SVG)
assets/fonts/           Saira (SIL Open Font License, see OFL.txt)
assets/icons/           app icons
tools/gen-vehicles.py   regenerates the vehicle art: python tools/gen-vehicles.py assets
tools/gen-scenery.py    regenerates the scenery art: python tools/gen-scenery.py assets
```
