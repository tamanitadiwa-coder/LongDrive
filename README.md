# LongDrive

A premium three-lane arcade racer by **TAMANY.TECH**.
HTML5 · CSS3 · vanilla JavaScript. No frameworks, no build step, no backend.

**Status:** v0.8.1: every run starts with one Ghost charge (same rule in the browser game and the mobile app); v0.8.0: global ranking — **Ranking** on the main menu (Top 100 by best single-run distance, score breaks ties; runs, best car; your own row marked even outside the Top 100; refresh, loading, empty and offline states), and game over shows your global rank, personal best and world records; runs are checked by the Worker for plausibility (not cheat-proof), runs finished offline are queued and ranked later, never given a made-up rank; v0.7.2: online saving switched on — the game uses the deployed Worker at https://longdrive.tamanitadiwa.workers.dev (25/25 live checks passed from the GitHub Pages site); Settings and game over say whether progress is on this phone only or also online; Delete online account in Settings; local development never touches the production registry; v0.7.1: online progress hardened for release — revision checks so an older phone can never overwrite newer server progress, per-phone shares so offline progress adds up, PIN hashes keyed with a Worker secret, PIN never kept on the phone, one-tap Cloudflare deploy + `check.html` to test the deployed Worker (still **not deployed**); v0.7.0: driver names protected by a 4-digit PIN and progress kept online with the name ("I've played before" brings it back after iPhone Safari deletes website data) — built and tested against the real worker locally, **live only once the registry is deployed** (`backend/handles/README.md`); v0.6.2: steering feedback (touch-down pulse + one per lane change; on iPhone an on-screen touch ring, and Safari's switch tick where iOS still allows it), firmer controller rumble, "YOUR PROGRESS IS SAVED" card in Settings; v0.6.1: real car recordings for engine, road, start rev, near miss, pass-by, crash and reward (credits in `AUDIO_CREDITS.txt`); the road no longer resets or jumps on Play, menu or restart and never runs out; files that fail to load are retried, with a Try again card instead of a dead screen; the debug overlay cannot be turned on in the published game; v0.6.0: earned paints, improved showroom, vibration, Ghost restart checks; v0.5.3: menu Play / Garage / Records / Settings, Back buttons on every screen; v0.5.2 stronger saves; v0.5.1 driver names, crash-resistant saves with export/restore, Save LongDrive help, pause → Back to Menu (on top of Stage 2.6 v0.5.0: launch soundtrack (Long Drive, Ghost Mode, After Dark) in one continuous shuffle player, five-channel mixer, real CC0 sound effects — credits in [`AUDIO_CREDITS.txt`](AUDIO_CREDITS.txt) (on top of Stage 2.5: menu + Garage, five cars unlocked by distance). Automated tests live in [`tests/`](tests/README.md).

- Live: <https://tamanitadiwa-coder.github.io/LongDrive/>

## Mobile app (Android first, iOS second)

The native app is a separate Expo / React Native / TypeScript project in [`mobile/`](mobile/README.md).
The browser game here and its GitHub Pages deployment are unchanged by it. To try it on an Android phone:
`cd mobile`, `npm install`, `npx expo start`, then scan the QR code with Expo Go. Game numbers stay in
`js/config.js`; the app's copy is generated from it (`node tools/sync-mobile-config.mjs`).

## The game

Three lanes, endless traffic. Swipe to change lanes, survive as long as you can.

- **Score:** 1 point per metre, plus near-miss bonuses.
- **Near miss (strict, Stage 2.3):** only a genuinely dangerous escape counts, for 50 × (combo + 1). See [Near misses](#near-misses).
- **Combo:** chain near misses within 3.6 s to raise it.
- **Difficulty:** speed rises from 108 to about 209 km/h, and traffic gets denser with more side-by-side pairs.
- **Fairness:** every new car is checked before it appears, so the player always has a reachable free lane. Collision boxes are slightly smaller than the cars.
- **Scenery:** the route blends through coast, cliffs, forest and bridge zones. Everything is anchored to real road distance, so nothing loops.

## Near misses

A near miss is judged once per car, from the real collision boxes and their relative motion (sub-sampled between the 60 Hz steps):

- **Collision:** the boxes overlap. You crash (or pass through it with Ghost active). No reward.
- **Ordinary pass:** a car in another lane goes by. You were never on a collision course. No reward.
- **Close pass:** right beside a car, or a dodge with time to spare. No reward.
- **Genuine near miss:** one reward, when **all** of these hold:
  - you were on a collision course with the car (its box was in your path);
  - you escaped it, or cut in just ahead of it, with a **time margin ≤ 0.12 s**. That's how much later (or earlier) the swerve would have hit;
  - the two boxes passed within **1.8 m** of each other without touching.

Both limits are in `CONFIG.nearMiss`. In practice only a swerve in roughly the last 0.05–0.15 s before contact counts; the window is narrower at higher speed. Each car can reward at most once. With `?debug=1`, the overlay shows the last verdict, its margin and its gap.

## GHOST

GHOST is a skill-earned emergency ability: for 1.8 s the car turns ghostly (ice-blue aura, short trail) and passes through traffic.

- **Earning:** every run starts with **1 charge and 0/3 energy** (`CONFIG.ghost.startCharges`; the browser game and the mobile app share this rule).
  - Each genuine near miss fills one segment of the meter.
  - A full meter stores exactly **one** charge if there's room. The meter resets either way: with storage full, nothing is stored, so there's no overflow.
  - **Requirement:** 3 near misses for the first Ghost. After each charge is **used**, the next needs one more: 3, 4, 5, 6 … The meter shows that many segments. Storing charges without using them doesn't raise it, and every run starts again at 3 (`CONFIG.ghost.energyBase`, `energyStepPerUse`).
  - Each car can reward only once. Collisions and driving *through* a car give nothing.
  - Dodges while Ghost is active are risk-free, so they don't count (`CONFIG.ghost.nearMissDuringGhost`).
- **Activate:** the GHOST button (bottom right), **Shift**, or **✕ / A** on a controller (**L1 / LB** also works).
  - One press uses one charge; holding never repeats.
  - It can't be activated with no charge, while active, paused, crashed or on a menu, or for 0.3 s after it ends.
- **Ending inside a car:** you stay ghosted until clear, capped at 0.8 s.
- **Storage** (maximum charges held) is earned through **career score**, the total of all finished runs, and set in `CONFIG.ghost.unlocks`:

  | Career score | Storage |
  |---|---|
  | 0 | 1 |
  | 10,000 | 2 |
  | 30,000 | 3 (maximum) |

  Unlocking storage never grants a charge. Unlocks are permanent, validated on load (never above 3), and backed up. Each run is recorded once.
- **HUD:** **GHOST charges/storage** (e.g. `GHOST 1/2`) plus an energy meter with one segment per near miss needed (3, 4, 5 …). You'll see "+1 GHOST" when a charge is stored and "GHOST FULL" when a cycle completes with storage full.

## Garage (Stage 2.5)

**Main menu:** Play · Garage · Records · Settings, plus **Ranking** when online saving is available (v0.8.0). Tapping the road still starts a run, and Space or ✕ / A works too.

**Showroom:** black, midnight-blue light and ice-blue accents. The car on show turns slowly on a pre-rendered 16-frame turntable; drag it to turn it yourself. Each car shows:
- its name and type, and owned / selected / locked status;
- the distance it needs and progress toward the next unlock;
- honest stats: lane-change time, width, length (the numbers the game really uses);
- eight paints.

**Actions:** **Select** an owned car, then **Drive** it.

**Controls:**
- **Touch:** ‹ › arrows to browse, tap the buttons.
- **Keyboard:** ← → browse, Enter selects or drives, Esc goes back.
- **Controller:** ← → browse, ↑ ↓ highlight, ✕ / A press, ○ / B back.

**The collection** (original designs: no brands, logos or badges). Unlocks are by **total distance driven** across finished runs, set in `GARAGE` in `js/config.js`:

| # | Car | Type | Unlocks at | Size (m) | Lane change |
|---|---|---|---|---|---|
| 1 | Arrow | Sports coupe (the existing car) | start | 1.74 × 4.56 | 0.170 s |
| 2 | Veloce | Mid-engine supercar | 20 km | 1.78 × 4.58 | 0.165 s |
| 3 | Furia | Wedge supercar | 60 km | 1.80 × 4.52 | 0.160 s |
| 4 | Atlas | Performance SUV | 120 km | 1.78 × 4.70 | 0.170 s |
| 5 | Kestrel GT | Rear-engine GT (final) | 250 km | 1.76 × 4.50 | 0.165 s |

A good run is roughly 2–4 km, so the final car is a long-term goal. **Balance:** cars that steer faster are also wider. Speed, traffic and difficulty are identical for every car, and the collision box is always 86 % × 92 % of the car's real size.

**Distance** accumulates over finished runs and is never reset by a crash or restart. Only the run itself counts, not the start screen's scenery drift. The game-over screen announces new cars.

**Saves (schema 2):**
- **Existing saves** are migrated in memory. The coupe stays owned and selected in its white paint. Best score, career, Ghost storage, stats and sound settings are untouched.
- **Old runs:** distance was never stored before, so past runs are credited with an estimate: career score minus 150 per near miss.
- **Safety copies:** the original v1 save is kept under `longdrive.save.v1`. A save that cannot be read is copied to `longdrive.save.unreadable` and never overwritten, and the game says so.
- **Backup:** unlocks and distance never go backwards between the main and backup copies.

**Assets:**
- **Turntables:** `assets/garage/*.webp` are about 1.1 MB for all five, about 200–230 KB each. The game loads only the car on show, and its neighbours a moment later.
- **Gameplay sprites:** about 20 KB each.
- **Offline:** everything is cached for offline play when the app is installed. Regenerate with `python tools/render-vehicles.py --garage`.

## Global ranking (v0.8.0)

- **Ranking** (main menu, shown only when the online registry is available) lists the Top 100 drivers by their best single run's distance; when two distances are equal the higher score ranks first, then whoever got there first. Each row: rank, name, best distance, best score, total runs, best car. Your row is outlined; if you're outside the Top 100 a "Your position" strip shows your rank and the drivers around you. Refresh button, loading/empty/offline states (offline shows the last list this phone saw, labelled with its time).
- **Game over:** the run is saved on the phone first, then sent to the Worker. The panel shows distance, score, previous and new personal best, and one of: NEW WORLD RECORD · NEW GLOBAL TOP 100 · NEW PERSONAL BEST · GLOBAL RANK #n · UP k · NO PERSONAL RECORD IMPROVEMENT. Offline it says "Result saved on this phone · world ranking pending" and sends the run when you're back online — it never shows a rank the server hasn't given.
- **Only reserved names are ranked** (name + PIN). Runs before v0.8.0 aren't on the board; the ranking starts from the first run sent with v0.8.0.
- **Honest limit:** the game runs on the phone, so the server can't watch the run. It checks every run against the game's own rules (time vs distance, speed curve, near-miss rate and combo, score maths, car, clock, duplicates, rate limits) and refuses impossible ones, but a careful cheater could still send a plausible fake run. It is not cheat-proof.

## Online names and progress (v0.7.0)

iPhone Safari deletes a website's stored data after about 7 days of Safari
use without a visit, and all `tamanitadiwa-coder.github.io` sites share one
storage space. No web page can prevent that, so once the registry is
deployed a player's progress is also kept online with their driver name:

- New driver: name + 4-digit PIN (easy PINs like 1234 refused).
- Uploaded after saves (≤ once a minute), after every run and on close;
  merged at start-up (nothing earned is lost; an older copy never wins).
- Phone lost its data: **I've played before** → name + PIN → all back.
- Settings: Change PIN · Reserve name with a PIN · Sign in with name + PIN.
- 5 wrong PINs lock the name for 15 min, then 24 h per further 5.
- Production address: `CONFIG.online.handleApi` (js/config.js). On localhost
  the game never uses it (tests use their own local Worker). Without it the
  game keeps everything on the phone, as before. Deploy (from an iPhone):
  `backend/handles/README.md`. After deploying, `check.html?api=<address>`
  tests the real Worker from the game's own website.

## Steering feedback and saving help (v0.6.2)

- **Touch steering** (LongDrive's "joystick" is the swipe surface): a short
  pulse when a finger lands, one per lane change, nothing while a finger
  rests or keeps dragging. Fired inside the touch event itself
  (`input.hooks` → `haptics.touch`).
  - Android browsers: `navigator.vibrate` (10 ms touch, 16 ms lane).
  - iPhone: no browser on iOS can vibrate the phone or rumble a controller.
    LongDrive shows an ice-blue ring under the finger and a chevron streak
    on each lane change (`js/ui/touch-fx.js`), and toggles a hidden
    `<input type=checkbox switch>` to ask for Safari's system tick (iOS 18+;
    unofficial, reportedly removed in iOS 26.5 — never relied on).
- **Controller:** lane rumble is now 60 ms (was 25 ms at 22%, too weak to
  feel on many pads); the edge-of-road bump is firmer.
- **Saving help:** Settings shows "YOUR PROGRESS IS SAVED" with the Home
  Screen steps for the player's browser. Saving is automatic; the Home
  Screen only makes LongDrive quicker to open (the button is now called
  "Add to Home Screen").

## Final polish (v0.6.1)

- **Sound:** the synthesised engine and wind placeholders are gone. The
  engine is two real recordings (a cabin at cruise, a race engine flat out)
  crossfaded and pitched with speed; the road bed is the cabin recording
  with the engine filtered out; each run starts with a real rev. Near miss,
  pass-by, crash and new-best sounds are real recordings too. Built by
  `tools/build-pixabay-sfx.py` from the owner's Pixabay downloads (not kept
  in the repo); everything is listed in `AUDIO_CREDITS.txt`.
- **Map:** the world is built once. Play, Back to Menu and Restart carry
  the road and scenery on from where they are (before, each rebuilt the
  world with a new seed, so scenery and zones jumped). The zone schedule
  extends itself, so very long sessions never run past its end.
- **Loading:** every game file gets three attempts; a missing piece of
  scenery is skipped; if the game still cannot start, players see a plain
  message with **Try again** (technical detail folded under "Details").
- **Debug:** impossible to enable on the published site; only on
  localhost or a development server on your own network.

## Paints, showroom and vibration (v0.6.0)

- **Paints are earned** by career distance (configurable in `js/config.js`
  `GARAGE.paints`): Arctic White 0 km · Ice Blue 5 · Racing Red 10 ·
  Midnight Black 15 · Graphite 25 · Silver 30 · Electric Violet 45 ·
  Midnight Blue 70 · Neon Lime 85 · Championship Gold 180. Cars stay at
  20 / 60 / 120 / 250 km. Existing players keep every colour they wear.
- **Showroom:** an improved image turntable (24 rendered views, one every
  15°) — not real-time 3D. Tyre contact shadows, a floor light pool and a
  faint floor reflection; drag with flick inertia, auto-rotate resumes.
- **Vibration** (Settings → Vibration): controller rumble where the browser
  supports it, phone vibration on Android browsers. iPhone browsers have no
  vibration API, so iPhones never vibrate (sound and visuals carry it).

## Driver names (v0.5.1)

Every player confirms a driver name before the menu opens (3–16 letters,
digits, `. _ -`; rules in `js/core/handle-rules.js`). Names are unique
ignoring case and separators (`NightRider` = `night_rider`).

- **Today (no registry deployed):** the name is kept on the device with the
  progress ("Saved on this device").
- **With the registry** (`backend/handles`, Cloudflare Worker + D1, free
  plan): names are reserved by the database's UNIQUE constraint; a name
  chosen offline is registered automatically when the game is next online.
  Deploy steps: [`backend/handles/README.md`](backend/handles/README.md), then
  set `CONFIG.online.handleApi`.
- Change it any time: Settings → Change name. Controller players can use
  "Suggest a name" — no typing needed.

## Saving (v0.5.1)

Progress saves on the device automatically after every run, unlock, paint
and name change — never only on exit. Each save is written to localStorage
(main + backup, read back) and to an IndexedDB history of the last 6 saves,
each with a checksum. Damaged or half-written copies are ignored; values that
only grow take the highest valid copy; nothing is ever silently reset (an
unreadable save is parked under `longdrive.save.unreadable`). Settings →
Progress → Export / Restore moves progress between phones as a file. There is
no cloud save yet.

## Vehicles (Stage 2.2)

Every vehicle is a real 3D model (body, cabin, glass, mirrors, bumpers, lights, tyres) rendered ahead of time by `tools/render-vehicles.py` from the game camera's own angle (49° above the road). That's why you see roofs, rear faces, gloss and true shadows instead of flat drawings.

- **Files:** small WebP sheets (about 130 KB for all of them). The game paints each colour at start-up, so drawing a car during play is still one image copy.
- **Hitboxes:** collision sizes in `js/config.js` are unchanged. The 3D models are built to exactly those sizes, and each car's ground footprint is drawn on its collision box.
- **Types:** coupe, sedan, hatchback and SUV, plus van and truck. The player's car is a white sports coupe with black-and-lime stripes.

## Sound (Stage 2.2)

All sounds are original, synthesised by `tools/gen-audio.py` into local MP3 files (about 800 KB, cached for offline play).

- **Engine:** two layers whose pitch follows speed. Accelerating opens the sound up, and slowing down darkens it. Wind noise rises with speed.
- **Effects:** passing-car whooshes, near-miss whoosh, collision impact, Ghost activation, Ghost energy hum, Ghost expiry, charge-earned chime, energy ticks, menu sounds and game over.
- **Music:** an optional original loop. Set Music to 0 to turn it off.
- **Controls:** the speaker button on the start and game-over screens, or **Sound** on the pause screen, sets effects volume, music volume and mute. Settings are saved in their own key (`longdrive.audio`), separate from your progress.
- **Sound check:** the same panel has **Test tone** (a pure oscillator, no files needed), **Engine**, **Near miss** and **Ghost** buttons. They work without starting a run, even while paused. Live diagnostics show files loaded, audio state, unlock, audio session, mute and volumes, what's playing, and any errors.
- **No noise build-up:** each sound has a voice limit and a minimum gap, with slight random variation, and a limiter sits on the output.
- **Pause and backgrounding:** game sound fades out on pause. Restarting stops leftovers. Leaving the app suspends all audio.
- **iPhone:** Safari only allows sound after you interact. Sound starts on your first tap or key press, and the game says so in the sound panel.
- **Silent switch:** v0.3.0 declared an "ambient" audio session, which lets iOS silence the game whenever the ring/silent switch is on. That was most likely why there was no sound. Since v0.3.1 the game declares a "playback" session (iOS 17+), like a video app: it should play with the switch on silent, at media volume. On iOS 16 and older, a silent audio loop started by your first tap does the same job. Side effect: starting the game's sound may pause music playing in another app. This is not yet verified on a physical iPhone.

## Opening

The TAMANY.TECH opening plays **every time the game is launched** — a new tab, a reopened browser or a cold start of the Home Screen app, online or offline. Sequence (about 3.5 s, while the game loads): black → TAMANY.TECH → POWERED BY TAMANY.TECH → LongDrive title with a loading line → start screen.

- It never reads or writes localStorage, sessionStorage or IndexedDB, so saved progress can't skip it and it can't touch saved progress.
- Once per launch: returning to the menu, restarting, pausing, or coming back from the background never replays it.
- A tap skips the rest once POWERED BY TAMANY.TECH has shown (after ~1.7 s). If loading is slow, the title and loading line stay until the game is ready.
- A new release downloaded mid-session does **not** reload the page (that would replay the opening); it opens on the next launch.
- Pure HTML/CSS, so it shows on the first frame and works offline.
- Automated tests skip it with a `window.__LONGDRIVE_TEST_NO_SPLASH__` flag injected before load; by hand, `?debug=1&splash=0`.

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
- To test on an iPhone on the same Wi-Fi, open `http://<PC-IP>:8000/?debug=tamany-dev`. Offline mode only works over HTTPS, so test it on GitHub Pages.

## Debug mode (developers only)

Never shown to players, and it cannot be turned on in the published game
at all (no link or key works on GitHub Pages or any public address). On
`localhost` use `?debug=1`. For a phone testing your PC over Wi-Fi
(192.168.x.x and other private addresses) use `?debug=tamany-dev` in a normal
browser tab. It never turns on in the Home Screen app. See `js/core/debug.js`.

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

| Device | Steer | GHOST | Start / restart / resume | Pause |
|---|---|---|---|---|
| Touch | Swipe left / right (one swipe = one lane) | GHOST button (bottom right) | Tap (start), Restart button (after a crash) | Pause button, or automatic when the app is hidden |
| Keyboard | ← → or A / D | Shift | Space / Enter | Esc / P |
| Controller (any brand) | D-pad ← → or left stick | **✕ / A** (L1 / LB also works) | ✕ / A on menus | MENU / OPTIONS (resume too) |

**Controllers (Stage 2.4: universal)**

- **Supported:** any controller the browser exposes through the Gamepad API, including PS4 DualShock 4, PS5 DualSense, Xbox and Bluetooth / third-party pads. Buttons are read by **position**, never by brand:
  - the bottom face button (PlayStation ✕, Xbox A) is GHOST during a run, and start / restart / press-highlighted on menus;
  - the menu button (OPTIONS, Menu ☰) is pause / resume;
  - the right face button (○ / B) means back.
- **GHOST:** one press uses one charge. Holding never repeats. Nothing happens with no charge, while paused, crashed, on a menu, or in the first 0.6 s after a crash (anti-mash). The press that starts or restarts a run never also triggers Ghost.
- **Menus without the touchscreen:**
  - D-pad or stick ↑↓ moves a lime highlight over the buttons of the pause, game-over, start and sound screens;
  - ✕ / A presses the highlighted button;
  - ←→ adjusts the volume sliders;
  - ○ / B goes back (closes the sound panel, resumes from pause).
- **Steering:** one press, or one push of the stick past 60%, is one lane. The push must be mainly sideways (|x| > 1.15 × |y|), so up/down or diagonal drift never counts. Holding never repeats. The stick must return inside 32% before it counts again. D-pad and stick together still give one lane (140 ms cooldown).
- **Several controllers:** the one you press last is the active one. Unplugging the active pad pauses the game, then hands over to any pad still connected. Reconnecting needs no reload. A button held while a pad (re)connects is ignored.
- **Non-standard pads** (the browser reports no "standard" mapping): the same face-button positions are used, and a D-pad reported as a hat axis or as axes 6/7 is decoded. This is best effort, because button layouts vary on such pads.
- **Battery:** with no controller connected, the game checks for one about once a second instead of 60 times.
- **iPhone:**
  - The browser may only see a Bluetooth controller after its first button press.
  - Controllers work in Safari. Inside a Home Screen app they may not be exposed, depending on the iOS version.
  - A controller button doesn't count as the tap Safari needs before sound can start, so tap the screen or a key once for sound.
- **The controller is optional:** touch and keyboard always work. The debug overlay (`?debug=1`) shows what the browser reports.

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
js/core/audio.js        sound: Web Audio engine, mixing, limits, iOS unlock
js/game/game.js         game controller: update, collisions, near misses, drawing
js/game/view.js         camera / perspective projection
js/game/road.js         asphalt, markings, lime edge lines
js/game/environment.js  zones, ground, sea, rails, scenery
js/game/traffic.js      spawning and movement
js/game/fairness.js     "is there always a way through?" check
js/game/player.js       lane changes, tilt, edge bump
js/game/scoring.js      distance, near misses, combos
js/game/progression.js  GHOST capacity from career score
js/game/assets.js       vehicle sheets + scenery SVG → ready-to-draw images
js/game/rng.js          seeded random numbers
js/ui/hud.js            HUD, menu / pause / game-over / sound screens
js/ui/garage.js         the Garage showroom (turntable, browse, select, paint)
assets/vehicles/        3D-rendered vehicle sheets (WebP) + vehicles.json (sizes, anchors)
assets/audio/           original synthesised sounds (MP3) + audio.json (loop points)
assets/garage/          Garage turntables (16 views per car, WebP) + garage.json
assets/scenery/         palms, rocks, bushes, trees (SVG)
assets/fonts/           Saira (SIL Open Font License, see OFL.txt)
assets/icons/           app icons
tools/render-vehicles.py renders the vehicles (numpy + Pillow): python tools/render-vehicles.py
tools/gen-audio.py      synthesises every sound (numpy + scipy + ffmpeg): python tools/gen-audio.py
tools/gen-scenery.py    regenerates the scenery art: python tools/gen-scenery.py assets
```
