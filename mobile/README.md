# LongDrive mobile (Android first, iOS second)

The native LongDrive app: Expo SDK 58 · React Native 0.88 · TypeScript · React Native Skia.
It lives only in `mobile/`. The browser game (repository root, GitHub Pages) and the
Cloudflare Worker are separate and unchanged by anything in this folder.

**Graphics: every screen and scene is reviewed against [VISUAL-QUALITY.md](VISUAL-QUALITY.md).** **Device testing: see [TESTING-ANDROID.md](TESTING-ANDROID.md)** (Expo Go, an installable APK, what to try, what to report, and the known performance risks).

## Run it on your Android phone (Expo Go)

You need: Node.js 22 LTS (22.13 or newer) or 24 LTS on your laptop, and the **Expo Go**
app from Google Play on your phone. Phone and laptop on the same Wi-Fi.

```
git pull
cd mobile
npm install
npx expo start
```

Scan the QR code with Expo Go (Android: the **Scan QR code** button inside Expo Go).
The first load takes a little while (Metro builds the app); after that, saving a file
reloads the app on the phone in a second or two.

If the phone can't reach the laptop (office/guest Wi-Fi, firewall), use
`npx expo start --tunnel` instead (it asks to install `@expo/ngrok` once).

If Expo Go says the project needs a **different SDK**, update Expo Go from Google Play.
If Play hasn't got SDK 58 yet, install Expo Go for SDK 58 from <https://expo.dev/go>.

Everything this app uses today is included in Expo Go: Skia, Reanimated, Gesture Handler,
haptics, AsyncStorage, SecureStore, fonts and Expo Router. No development build is needed yet.

## Development build (later: controllers, advanced audio, store builds)

Expo Go can't load custom native code. Two planned features need it:
- **Game controllers (DualShock 4 / Xbox):** a small native module per platform
  (Android `InputDevice`/`KeyEvent`, iOS `GameController`).
- **Low-latency audio mixing:** `react-native-audio-api` (Software Mansion).

When they arrive, you build your own "Expo Go with LongDrive's native code" once in the cloud
(free EAS plan, no Android Studio needed):

```
npm install -g eas-cli
eas login                      # free expo.dev account
cd mobile
eas build --profile development --platform android
```

Install the APK from the link EAS gives you, then run `npx expo start --dev-client`
and open the project from that app instead of Expo Go. JavaScript changes still reload
instantly; you only rebuild when native code changes. (An `eas.json` with the profiles
is added together with the first native module.)

iOS follows the same path once the Apple Developer Program (US$99/year) is approved;
Android development never waits for it.

## What works now (Phases 2A–2C)

| Feature | State |
| --- | --- |
| TAMANY.TECH opening on every launch (skippable after 1.7 s) | Implemented · **not yet seen on a phone** |
| Main menu (Play, Garage, Ranking, Settings) over the real game world in attract mode | Implemented · rendered with the real Skia renderer in tests |
| **The game:** traffic, fairness check, strict near misses, combo score, Ghost (1 charge at the start of every run, 3 genuine near misses per earned charge, one more after each charge used, storage 1–3 by career score), crashes with slow motion, flash and camera kick, scenery zones, speed lines | Implemented · **step-for-step identical to the browser game** over 24 seeded runs (83 near misses, 17 Ghost uses), every result accepted by the server's run check |
| HUD: score, best, combo, near-miss popup, Ghost button with charge ring, pause | Implemented |
| Game over: score, best, distance, near misses, top combo, new best, Ghost storage and garage unlocks | Implemented |
| Career: finished runs (once per run id), runs left from pause (distance only), unlocks — the browser game's rules | Implemented · unit tested |
| Garage: 5 cars and 10 paints unlocked by career distance, 24-view turntable (drag / flick), selection saved | Implemented · paint pipeline tested with the real art |
| Ranking: live world Top 100 from the existing Worker, refresh, loading / empty / offline (last saved list) | Implemented · not yet run against the live Worker from a phone |
| Settings: vibration on/off; haptics for lane, edge, near miss, charge, Ghost, crash, game over, unlock | Implemented · **must be felt on a phone** |
| Touch steering: browser swipe rules (22 px, 1.2× sideways, one lane per touch, 2-deep 220 ms buffer); Android back = pause; leaving the app pauses | Implemented |

Not there yet, by plan (Phase 2D): sound and music; name + PIN sign-in; your own ranking
position; sending runs to the world ranking (game over says so); cloud progress; the offline
run queue. Controllers come with a development build. Frame rate on real phones is not
measured yet — please tell me how it feels on yours.

## How it is built

```
mobile/
  app/                     screens (Expo Router): _layout, index (menu), play, garage, ranking, settings
  src/engine/              pure TypeScript game logic — no React, no Skia
    config.generated.ts    GENERATED from ../js/config.js (node ../tools/sync-mobile-config.mjs)
    rng.ts view.ts loop.ts player.ts scoring.ts fairness.ts traffic.ts environment.ts game.ts
  src/render/              Skia drawing: GameCanvas.tsx, scene.ts, road.ts, environment.ts, assets.ts, paint.ts, sprites.ts
  src/input/               swipe steering, lane buffer
  src/garage/              catalogue, turntable
  src/persistence/         save (AsyncStorage, schema 4, checksum + backup)
  src/net/                 client for the existing Worker
  src/ui/                  theme, opening, wordmark, shared controls
  assets/                  car and showroom art re-rendered sharper for phones (tools/render-vehicles.py,
                           150 / 120 px per metre), Saira fonts (OFL), app icons
  tests/                   Jest (real Skia renderer via CanvasKit)
```

- **One source of truth for game numbers:** `js/config.js`. The mobile copy is generated, and
  the test runner fails if they differ.
- **Engine parity:** `tests/mobile_engine_test.mjs` (repository root) runs this TypeScript engine
  next to the browser game's JavaScript and requires identical results: random numbers, road hash,
  camera projection, steering, speed curve, clock rules, and 24 whole seeded runs (traffic,
  scenery, near misses, score, Ghost, crash) compared after every 1/60 s step.
- **Rendering:** each frame is one Skia Picture recorded on the JavaScript thread from a fixed
  60 Hz simulation step and handed to the canvas through a Reanimated shared value. The road,
  car paint and car placement are the browser game's code, ported. Frame rate on real phones
  is **not measured yet**; that is the first thing to check (Phase 2B).

## Checks

```
cd mobile
npm run typecheck      # TypeScript
npm test               # Jest: save + Skia rendering with the real artwork
cd ..
node --no-warnings tests/mobile_engine_test.mjs   # engine parity with the browser game
node tools/sync-mobile-config.mjs --check         # config matches js/config.js
```

## Rules settled

- **Ghost:** every run starts with **one** charge. Three genuine near misses earn the next one,
  and each charge used raises that by one (3, 4, 5 …). Storage (1–3) grows with career score. One
  setting, `CONFIG.ghost.startCharges` in `js/config.js`, drives the browser game (v0.8.1) and this app.
- **Garage cars and traffic are separate:**
  - The garage holds the five player cars, drawn from the player sprites (`player`, `veloce`,
    `furia`, `atlas`, `kestrel`): Arrow, Veloce, Furia, Atlas and Kestrel GT.
  - Traffic uses its own six categories: hatchback, sedan, coupé, SUV, van and truck.
  - A test fails if the two ever share a sprite. The Arrow's save id is `coupe` for compatibility
    with existing saves; it is drawn and named from its own player sprite, never the traffic coupé.
- **App ID** `tech.tamany.longdrive` (Android package and iOS bundle ID). Can be changed until the
  first store upload, never after.
