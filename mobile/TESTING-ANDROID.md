# LongDrive — Android device test (candidate 1)

This is the first build to try on a real phone. Nothing in it has run on a phone yet:
everything below is what you are checking for the first time.

## A. Quickest: Expo Go (no account, no build)

You need, on the laptop: **Node.js 22.13+ or 24 LTS** (`node -v` to check) and Git.
On the phone: **Expo Go** from Google Play, version for **SDK 58**. If Expo Go later says the
project needs a different SDK, update it, or install the SDK 58 version from <https://expo.dev/go>.

```
git pull
cd mobile
npm install
npx expo start
```

Open Expo Go → **Scan QR code**, and scan the code in the terminal. Same Wi-Fi for both.
No connection? Stop it (Ctrl+C) and run `npx expo start --tunnel`.

### Test the real speed, not the debug speed

`npx expo start` runs the JavaScript in **development mode**: extra checks, no optimisation,
noticeably slower. Judge smoothness with production JavaScript instead:

```
npx expo start --no-dev --minify
```

Then turn on **Settings → Frame rate meter** and play. The meter shows
`fps · ms per frame (worst) · long frames · cars on the road · dev/prod JS`.

## B. Installable APK (no Expo Go, closest to the real app)

Builds in Expo's cloud on the free plan (a free expo.dev account; no Android Studio, no Mac):

```
npm install -g eas-cli
eas login
cd mobile
eas build --profile preview --platform android
```

The first time, answer **yes** to creating the project and to generating an Android keystore
(Expo keeps it for you). When the build finishes (often 10–20 minutes in the free queue), open the
link it prints **on your phone** and install the APK (allow "install unknown apps" for your browser
when Android asks). This APK has the release JavaScript engine, so its frame rate is the honest one.

## What to try

1. **Launch:** black screen → POWERED BY TAMANY.TECH → LongDrive title → menu. A tap skips it after about 1.7 s.
2. **Menu:** the road moves behind the menu with scenery (palms, rocks, sea) and your white Arrow.
3. **Play:** swipe left/right. One swipe = one lane; a quick double swipe = two lanes. You should feel a light tap per lane change and a firmer one when you steer into the edge.
4. **Ghost:** the button (bottom right) starts **ready** with **1/1**: tap it and drive through a car. Three genuine near misses earn the next charge (the ring fills); after using one, the next needs four.
5. **Near misses:** dodge late: lime flash on that side, "+points" popup, combo ×2, ×3 … top right.
6. **Crash:** slow motion, flash, game over with score, best, distance, near misses, top combo. Restart and Main menu.
7. **Pause:** the pause button and the Android back button both pause. Leaving the app pauses too.
8. **Garage:** turn the car with your finger; paints and locked cars show the km they need. Drive about 10 km in total and Racing Red unlocks.
9. **Ranking:** the world Top 100 loads; in airplane mode it shows the last saved list.
10. **Settings:** switch Vibration off and check steering is silent.

## What to send back

- Phone model and Android version.
- With **--no-dev --minify** (or the APK) and the meter on: the **fps** and **ms** numbers early in a run, and again after about 2–3 minutes when traffic is heavy (or a screenshot of the meter).
- Anything that looks wrong compared with the browser game: colours, sizes, sprites, positions.
- Whether steering feels instant or late, and whether vibration feels right.
- Any red error screen: a screenshot of it.

## Known performance risks

| Risk | Why | What happens next |
| --- | --- | --- |
| **JavaScript work per frame** | Each frame is rebuilt on the JavaScript thread: about 360 draw calls plus about 400 transform calls and the road/scenery path building in heavy traffic (measured in `tests/drawcost.test.ts`). The simulation itself is tiny (0.02 ms per step). | If phones drop frames: cache the road and roadside as layers that only scroll, draw scenery and traffic with one Skia atlas call each, and move picture recording to the UI thread. |
| **Development mode in Expo Go** | Plain `npx expo start` is several times slower than release JavaScript. | Always judge with `--no-dev --minify` or the APK. |
| **Heavy traffic late in a run** | Up to about 14 cars on screen near 200 km/h, each with a shadow and sprite. | Measured by the meter's "cars" and "worst ms". |
| **Garbage collection pauses** | Rectangles and colours are created each frame; a collection can cost one frame. | Visible as "long" frames; reuse the objects if it shows. |
| **GPU fill on low-end phones** | Full-screen layers: ground, road, haze, vignette, flashes. | Lower the drawing resolution on weak GPUs if needed. |
| **120 Hz phones** | The picture is redrawn every display frame; the simulation stays at 60 Hz. | If 120 Hz costs too much, cap drawing at 60 fps. |
| **First load of sprites** | All traffic paints are prepared once at start (a short delay before the cars appear on a slow phone). | Prepare them during the opening instead. |

None of these optimisations is applied before your measurements. The current build is exactly
the code that matches the browser game step for step.
