# LongDrive mobile (Android first, iOS second)

The native LongDrive app: Expo SDK 58 · React Native 0.88 · TypeScript · React Native Skia.
It lives only in `mobile/`. The browser game (repository root, GitHub Pages) and the
Cloudflare Worker are separate and unchanged by anything in this folder.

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

## What works now (Phase 2A)

| Feature | State |
| --- | --- |
| TAMANY.TECH opening on every launch (skippable after 1.7 s) | Implemented · bundle verified · **not yet seen on a phone** |
| Main menu: Play, Garage, Ranking, Settings, over the moving road with your car | Implemented |
| Game screen foundation: real road, your car in its paint, real speed curve (108 → 209 km/h), swipe steering with the browser game's rules and lane buffer, pause, Android back = pause | Implemented · engine parity tested |
| Garage: 5 cars and 10 paints unlocked by career distance, 24-view turntable (drag / flick), selection saved | Implemented · paint pipeline tested with the real art |
| Ranking: live world Top 100 from the existing Worker, refresh, loading / empty / offline (last saved list) states | Implemented · not yet run against the live Worker from a phone |
| Settings: vibration on/off (real haptics on Android and iPhone), controls, about | Implemented |
| Saves: browser-compatible schema 4 shape and checksum, backup copy, defensive loading | Implemented · unit tested |

Not there yet, by plan: traffic, crashes, near misses, combo, score, Ghost (2B/2C);
sound and music, accounts (name + PIN), your own ranking position, run submission,
cloud progress and offline run queue (2D); controllers (2D/2E, needs a development build).
The game screen says it is a driving preview until traffic arrives. Driving it does not
add to your career distance, because those runs follow none of the real game's rules yet.

## How it is built

```
mobile/
  app/                     screens (Expo Router): _layout, index (menu), play, garage, ranking, settings
  src/engine/              pure TypeScript game logic — no React, no Skia
    config.generated.ts    GENERATED from ../js/config.js (node ../tools/sync-mobile-config.mjs)
    rng.ts view.ts player.ts loop.ts drive.ts
  src/render/              Skia drawing: road.ts, scene.ts, paint.ts (car paints), sprites.ts, DriveCanvas.tsx
  src/input/               swipe steering, lane buffer
  src/garage/              catalogue, turntable
  src/persistence/         save (AsyncStorage, schema 4, checksum + backup)
  src/net/                 client for the existing Worker
  src/ui/                  theme, opening, wordmark, shared controls
  assets/                  copies of the browser game's car art + Saira fonts (OFL), app icons
  tests/                   Jest (real Skia renderer via CanvasKit)
```

- **One source of truth for game numbers:** `js/config.js`. The mobile copy is generated, and
  the test runner fails if they differ.
- **Engine parity:** `tests/mobile_engine_test.mjs` (repository root) runs this TypeScript engine
  next to the browser game's JavaScript and requires identical results: random numbers, road hash,
  camera projection, steering traces, speed curve, distance, clock rules.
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

## Decisions to confirm

- **App ID** `tech.tamany.longdrive` (Android package and iOS bundle ID). It can be changed
  freely until the first upload to Google Play or the App Store, never after.
- **Ghost at the start of a run:** the brief says one charge, but the v0.8.0 code starts every
  run with **0** charges (the first charge needs 3 genuine near misses). The mobile port follows
  the code until you decide; it is one constant.
- **Car names:** Coupé, Sedan, Hatchback, SUV, Van and Truck are the traffic types in v0.8.0.
  The garage holds five player cars (Arrow, Veloce, Furia, Atlas, Kestrel GT) and the port keeps them.
