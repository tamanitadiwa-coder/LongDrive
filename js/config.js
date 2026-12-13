// LongDrive — central configuration.
// Every tunable number lives here so balancing never means hunting
// through the code. Distances are metres, speeds metres/second, times seconds.

export const CONFIG = Object.freeze({
  version: '0.8.1',

  loop: Object.freeze({
    stepHz: 60,          // fixed simulation rate (updates per second)
    maxFrameSec: 0.25,   // longest gap we simulate after a stall/tab switch
    maxStepsPerFrame: 8, // safety cap so a slow device never spirals
  }),

  render: Object.freeze({
    maxDpr: 3,           // iPhone 15 is 3x
    fallbackDpr: 2,      // used automatically if drawing is measured as too slow
    slowWorkMs: 10,      // average draw+update time that triggers the fallback
  }),

  lanes: Object.freeze({
    count: 3,            // the original three-lane concept — do not change
  }),

  input: Object.freeze({
    swipeMinPx: 22,          // horizontal travel that commits a lane change
    swipeDominance: 1.2,     // |dx| must exceed |dy| × this to count as horizontal
    tapMaxPx: 10,            // movement allowed for a press to still be a tap
    tapMaxMs: 300,           // duration allowed for a press to still be a tap
    laneBufferSize: 2,       // max queued lane changes
    laneBufferTtlMs: 220,    // queued changes older than this are discarded
  }),

  gamepad: Object.freeze({
    stickOn: 0.6,        // left stick must pass 60% to count as a lane change…
    stickOff: 0.32,      // …and come back inside 32% before it can count again
    stickDominance: 1.15, // and be mainly sideways: |x| > |y| × this (no up/down or diagonal drift)
    cooldownMs: 140,     // minimum time between controller lane changes
    restartGuardMs: 600, // ✕ can't restart until this long after a crash
  }),

  // Soundtrack (assets/music, prepared by tools/prepare-music.py from the
  // owner's recordings). Display names live HERE and only here.
  music: Object.freeze({
    base: 'assets/music/',
    rev: 'm1',             // bump when a song file changes (its own cache, not re-downloaded on every release)
    silence: 'assets/audio/silence.mp3',
    crossfadeSec: 2.5,     // overlap between one song and the next
    fadeInSec: 3,          // the first song of a session rises from silence
    skipFadeSec: 0.8,      // a manual skip is quicker
    // how loud the song sits on each screen (never restarts it)
    moods: Object.freeze({ menu: 1, drive: 0.78, pause: 0.55 }),
    tracks: Object.freeze([
      Object.freeze({ id: 'long-drive', title: 'Long Drive', file: 'long-drive.m4a', sec: 162.4, role: 'main anthem' }),
      Object.freeze({ id: 'ghost-mode', title: 'Ghost Mode', file: 'ghost-mode.m4a', sec: 137.9, role: 'intense, futuristic' }),
      Object.freeze({ id: 'after-dark', title: 'After Dark', file: 'after-dark.m4a', sec: 185.7, role: 'atmospheric night driving' }),
    ]),
  }),

  // Online services: unique driver names (with a PIN) and progress kept online.
  // The registry Worker is backend/handles, deployed on Cloudflare (free plan).
  // Empty = off: names and progress stay on the phone only, and the game says so.
  // The game is always fully playable offline; this only adds the online copy.
  online: Object.freeze({
    handleApi: 'https://longdrive.tamanitadiwa.workers.dev',
    timeoutMs: 8000,
  }),

  // Default mix (0–1, player-adjustable in Settings → Sound).
  mix: Object.freeze({ music: 0.30, engine: 0.75, road: 0.55, fx: 0.75, ui: 0.50 }),

  storage: Object.freeze({
    key: 'longdrive.save',
    schemaVersion: 4,    // 4 = Stage 4: earned paints; 3 = v0.5.1: player identity + records; 2 = Stage 2.5: distance + garage (old saves are migrated)
  }),

  // Camera and road geometry (matches the reference composition).
  view: Object.freeze({
    laneWidth: 3.6,      // metres
    laneScreen: 0.30,    // one lane = 30% of screen width at the player's depth
    shoulder: 0.55,      // metres from outer lane edge to the edge line
    playerY: 0.745,      // player car centre, fraction of screen height
    horizonY: -0.36,     // vanishing point (above the top of the screen)
    depthK: 38,          // perspective strength in metres (smaller = stronger)
  }),

  player: Object.freeze({
    type: 'player',
    laneChangeSec: 0.17, // duration of one lane change
    acceptNextAt: 0.62,  // a buffered swipe starts once a change is this far through
    startSpeed: 30,      // 108 km/h
    maxSpeed: 58,        // 209 km/h
    rampSec: 95,         // time constant of the difficulty curve
    attractSpeed: 20,    // road speed on the start screen
  }),

  traffic: Object.freeze({
    spawnAhead: 104,     // metres ahead where new traffic appears (just above the screen)
    despawnBehind: 16,
    intervalEasy: 1.30,  // seconds between spawns at the start…
    intervalHard: 0.40,  // …and at full difficulty
    pairEasy: 0.04,      // chance a spawn is two cars side by side
    pairHard: 0.42,
    sameLaneGap: 7,      // minimum bumper gap between cars in one lane
    // Fairness check: the player must always have a reachable free lane.
    fairLaneChangeSec: 0.36, // lane change + human reaction margin
    fairMargin: 0.7,         // metres of extra clearance assumed around cars
    fairStep: 1 / 30,
  }),

  scoring: Object.freeze({
    pointsPerMetre: 1,
    nearMissBase: 50,      // points = base × (combo + 1)
    comboWindowSec: 3.6,   // time to land the next near miss before the combo ends
    maxCombo: 20,
  }),

  // Strict near misses (Stage 2.3) — see game.js "Near misses".
  // Measured between the real collision boxes, never by lane or proximity alone.
  nearMiss: Object.freeze({
    maxMarginSec: 0.12,    // you escaped (or cut in) at most this long before it would have been a crash
    maxGapM: 1.8,          // and the two boxes passed within this distance of each other (never touching)
  }),

  // GHOST: a skill-earned emergency ability — the car turns ghostly and
  // passes through traffic for a short time. Every run starts with ONE charge
  // (startCharges) and 0 energy; genuine near misses fill the meter (3, then
  // 4, 5, 6 … — one more after each charge used) and a full meter stores
  // 1 charge if there is room. The browser game and the mobile app share this.
  ghost: Object.freeze({
    startCharges: 1,       // charges at the start of every run (never above storage)
    // Genuine near misses needed for the NEXT charge: 3 for the first Ghost,
    // then one more after each charge is used (consumed) in the run: 3, 4, 5, 6 …
    energyBase: 3,
    energyStepPerUse: 1,
    nearMissDuringGhost: false, // risk-free near misses while immune don't count
    durationSec: 1.8,      // immunity window
    maxGraceSec: 0.8,      // if it ends while inside a car, stay ghosted until clear (capped)
    relockSec: 0.3,        // after it ends, ignore presses this long (no accidental chaining)
    warnSec: 0.45,         // the car flickers in the last part so the end is never a surprise
    maxCapacity: 3,        // storage hard cap, whatever the progression says
    // Permanent storage progression by CAREER score (total of all runs).
    unlocks: Object.freeze([
      Object.freeze({ charges: 1, careerScore: 0 }),
      Object.freeze({ charges: 2, careerScore: 10000 }),
      Object.freeze({ charges: 3, careerScore: 30000 }),
    ]),
  }),

  crash: Object.freeze({
    slowMoSec: 0.75,       // world slows to a stop over this time
    shakePx: 7,
  }),
});

// Vehicle catalogue. Sizes in metres (match the SVG art: 1 unit = 2 cm), speeds in m/s.
// Stage 2.1: bodies narrowed ~11% for sleeker proportions; collision boxes
// stay 86% × 92% of these sizes, so they shrink with the visible body.
export const VEHICLES = Object.freeze({
  player: { w: 1.74, l: 4.56 },
  hatch: { w: 1.56, l: 4.00, speed: [15, 21], weight: 0.20, colors: 'all' },
  sedan: { w: 1.62, l: 4.64, speed: [16, 23], weight: 0.26, colors: 'all' },
  coupe: { w: 1.70, l: 4.52, speed: [18, 24], weight: 0.14, colors: 'all' },
  suv: { w: 1.76, l: 4.80, speed: [15, 21], weight: 0.18, colors: 'all' },
  van: { w: 1.80, l: 5.24, speed: [13, 18], weight: 0.12, colors: ['white', 'silver', 'black', 'orange', 'yellow'] },
  truck: { w: 2.10, l: 8.00, speed: [11, 15], weight: 0.10, colors: ['white', 'red', 'blue', 'silver'] },
});

// Paint colours (restrained, premium).
export const PAINT = Object.freeze({
  white: '#eceff2',
  black: '#17191c',
  silver: '#a6abb1',
  red: '#b5121b',
  blue: '#1f4fc4',
  yellow: '#e4b31a',
  orange: '#e2701c',
  green: '#3f7a3b',
});

// Garage (Stage 2.5): the player's collection. Original designs — no brands.
// Cars unlock by CUMULATIVE distance driven (career.distance, metres): every
// finished run, plus the distance of runs left from the pause menu (v0.5.1). Tune the thresholds here after play-testing.
// Collision sizes and lane-change times differ by only a few percent:
// speed and difficulty are the same for every car.
export const GARAGE = Object.freeze({
  cars: Object.freeze([
    Object.freeze({ id: 'coupe', name: 'Arrow', kind: 'Sports coupe', sprite: 'player', w: 1.74, l: 4.56, laneChangeSec: 0.17, unlockKm: 0, paint: 'white' }),
    Object.freeze({ id: 'veloce', name: 'Veloce', kind: 'Mid-engine supercar', sprite: 'veloce', w: 1.78, l: 4.58, laneChangeSec: 0.165, unlockKm: 20, paint: 'red' }),
    Object.freeze({ id: 'furia', name: 'Furia', kind: 'Wedge supercar', sprite: 'furia', w: 1.80, l: 4.52, laneChangeSec: 0.16, unlockKm: 60, paint: 'violet' }),
    Object.freeze({ id: 'atlas', name: 'Atlas', kind: 'Performance SUV', sprite: 'atlas', w: 1.78, l: 4.70, laneChangeSec: 0.17, unlockKm: 120, paint: 'midnight' }),
    Object.freeze({ id: 'kestrel', name: 'Kestrel GT', kind: 'Rear-engine GT', sprite: 'kestrel', w: 1.76, l: 4.50, laneChangeSec: 0.165, unlockKm: 250, paint: 'silver' }),
  ]),
  // Paints are EARNED (Stage 4): new players start with Arctic White only;
  // each colour unlocks at a career distance (km) and stays unlocked forever.
  // Any unlocked paint fits any owned car. Order = the order of the ladder.
  // Evidence for the spacing: a decent run covers ~3–5 km (≈100 s at speed),
  // so the first colours come every 1–2 runs, later ones every few runs.
  paints: Object.freeze({
    white: Object.freeze({ name: 'Arctic White', hex: '#eceff2', unlockKm: 0 }),
    glacier: Object.freeze({ name: 'Ice Blue', hex: '#5fb4d4', unlockKm: 5 }),
    red: Object.freeze({ name: 'Racing Red', hex: '#b5121b', unlockKm: 10 }),
    black: Object.freeze({ name: 'Midnight Black', hex: '#131518', unlockKm: 15 }),
    graphite: Object.freeze({ name: 'Graphite', hex: '#3b3f45', unlockKm: 25 }),
    silver: Object.freeze({ name: 'Silver', hex: '#b6c0c8', unlockKm: 30 }),
    violet: Object.freeze({ name: 'Electric Violet', hex: '#7a3cf0', unlockKm: 45 }),
    midnight: Object.freeze({ name: 'Midnight Blue', hex: '#1d2d55', unlockKm: 70 }),
    volt: Object.freeze({ name: 'Neon Lime', hex: '#b9e21a', unlockKm: 85 }),
    gold: Object.freeze({ name: 'Championship Gold', hex: '#c9a43a', unlockKm: 180 }),
  }),
  // Existing saves (v1) never recorded distance. Their past runs are credited
  // with an estimate: career score minus this many points per near miss
  // (score was 1 point per metre plus near-miss bonuses of 100+).
  migrateBonusPerNearMiss: 150,
});
