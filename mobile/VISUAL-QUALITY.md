# LongDrive graphical quality checklist

Every major screen and gameplay scene is reviewed against this list before a build is called
ready. "Works" is not "done": a scene passes only when it looks intentionally designed at real
phone resolution.

## How scenes are reviewed

- **Gameplay scenes:** `tests/review.test.ts` renders them with the real Skia renderer (CanvasKit)
  at **390 × 844 points × 3 = 1170 × 2532 pixels**, with the app's own art, and writes PNGs:

  ```
  LONGDRIVE_REVIEW_OUT=/tmp/review LONGDRIVE_RES_CAP=150 npx jest tests/review.test.ts
  ```

  The scenes: menu, each zone (coast, cliffs, forest, bridge), early run, heavy traffic, near miss,
  Ghost, crash.
- **Screens:** opening, menu, garage, ranking, settings and the game HUD are screenshotted from a
  throwaway web build of the same code at 390 × 844 points.
- **On a phone:** colour, motion, frame pacing and touch feel are judged only on real devices, so
  every item marked *device* stays open until then.

## Checklist

### Identity and layout

1. Black `#000000` and midnight `#080D18` surfaces; ice `#A9DFFF` / cyan `#75CFFF` accents. Lime
   only for the wordmark and near-miss moments.
2. One typeface family (Saira): Semi Bold for text and labels, Extra Bold Italic for the wordmark,
   names and numbers. Spaced capitals for labels.
3. A clear hierarchy on every screen: one primary action (white button), secondary actions quiet.
4. Respect the safe areas, a 24 pt side margin and consistent vertical rhythm.
5. No emoji, no placeholder art, no generic icons; no cards stacked for their own sake.
6. No hard-edged overlays on the live scene: fades are gradients that start and end at zero.

### Road and world

7. The asphalt reads as asphalt at 3×: grain, wheel tracks, patches and joints, anchored to the
   world.
8. Road markings are crisp: anti-aliased edges, no shimmer, no gaps between frames.
9. The roadside has texture at close range, with no flat colour fields or blocky patterns.
10. Scenery is sharp at the phone's resolution, with soft, grounded shadows.
11. Zone changes (coast → cliffs → forest → bridge) cross-fade, never pop.

### Vehicles

12. Cars are sharp at the phone's resolution, both near and far.
13. Paint, clear coat and tail lights hold up at every colour.
14. Every car has a soft ground shadow, matched to its size and depth.
15. Lane changes ease with body tilt; there is no jitter between simulation steps (blended drawing).

### Effects

16. Near miss: a short, clean accent on that side, never a wash of colour over the screen.
17. Ghost: a translucent car with a soft ice glow, a short trail and a soft ring of light. The
    end flicker warns, never strobes.
18. Crash: impact at the point of contact, slow motion, a short camera kick, a light flash.
    Never a blank white screen.
19. Speed lines and motion streaks build with speed and stay subtle.

### Screens

20. Opening: timed, centred, readable, skippable, every launch.
21. Menu: the car and the road are visible and composed between title and buttons.
22. Garage: a showroom (floor, light, reflection), sharp turntable views, smooth drag and spin,
    paint changes without a blank frame.
23. Ranking: designed loading, empty and offline states, never a blank page.
24. HUD: score, best, combo and Ghost legible over any scene, and clear of the car.
25. Game over and pause: one primary action, results in a clear order.

### Performance (quality must hold at speed)

26. 60 fps on realistic Android hardware in heavy traffic (device).
27. No visible hitch when traffic sprites, scenery or the garage are prepared (device).
28. Draw work per frame stays within budget: `tests/drawcost.test.ts` fails above 450 draw calls.

## Review: Android test candidate 2

| # | Result | Notes |
| --- | --- | --- |
| 1–5 | Pass | Screens reviewed from screenshots. One open item: the game-over and pause layouts were checked in code only (no screenshot yet). |
| 6 | **Fixed** | The menu had two flat dark rectangles with hard edges. Now a single smooth gradient. |
| 7–8 | Pass | Same asphalt and markings as the browser game, anti-aliased. Crisp at 3×. |
| 9 | **Fixed** | The browser's rectangular ground patches looked blocky at 3×. Replaced with a procedural ground texture in true perspective: one draw call, drawing only, no effect on play. |
| 10 | **Fixed** | Scenery was rasterised at 256 / 160 px (soft on phones). Now sized to the screen: up to 768 px for palms and trees, 512 px for rocks and bushes; shadows 64 px. |
| 11 | Pass | The browser game's 180 m cross-fade. |
| 12 | **Fixed** | Car art re-rendered at 150 px per metre for the app (was 100), using the same tool and models; the browser's art is unchanged. |
| 13–15 | Pass | Same paint pipeline as the browser game, now sampled smoothly (high-quality scaling). |
| 16 | **Fixed** | The near-miss glow covered 22% of the screen width as a lime haze. Now 12%, with a softer peak. |
| 17 | **Fixed** | The aura was barely visible and the start ring was a hard outline. Now a real blurred ice glow and a soft ring of light. |
| 18 | **Fixed** | The crash washed the whole screen white. Now a warm bloom at the contact point, fine amber sparks thrown sideways for under a second, and a flash at a fifth of the old strength. |
| 19 | Pass | |
| 20 | Pass | |
| 21 | **Fixed** | The car sat hidden behind the buttons. The menu camera now frames it mid-screen (same perspective; the game screen is unchanged). |
| 22 | **Fixed** | The turntable was rendered at 76 px per metre and stretched about 2.7× (blurry). Re-rendered at 120 px per metre. Added a midnight floor, a horizon light and a soft overhead light. A paint change keeps the old view until the new one is ready. |
| 23 | **Fixed** | Offline with no saved list was an almost blank page. Now a designed message with Try again, and the column headers are hidden when the list is empty. |
| 24–25 | Pass (screenshot of the HUD; game over in code) | |
| 26–27 | **Open: device** | Needs your phone. |
| 28 | Pass | 359 draw calls in a heavy frame (unchanged: the ground texture replaced the old patch layers). |

### Still to raise (next visual passes)

- **Scenery art.** The palms, rocks and bushes are flat vector drawings (the browser game's); they
  are now sharp, but not yet as detailed as the cars. The next step is to render them in 3D with the
  car tool's rasteriser (lit, with soft self-shadowing) so they match the cars.
- **Lighting.** The road and world currently have one fixed light. A later pass could add a subtle
  sun-warmth gradient and contact shadows along the rails.
- **Game-over and pause** get a screenshot review on the next pass, and a short animated count-up of
  the score.
