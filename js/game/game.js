// LongDrive — the game: ties road, environment, traffic, player and
// scoring together. Simulation runs in fixed steps (update); drawing
// reads the state and blends between steps (render). No allocation in
// the per-frame paths beyond what the browser does internally.

import { CONFIG, VEHICLES } from '../config.js';
import { createRng } from './rng.js';
import { createView } from './view.js';
import { createRoad } from './road.js';
import { createEnvironment } from './environment.js';
import { createTraffic } from './traffic.js';
import { createPlayer } from './player.js';
import { createScoring } from './scoring.js';

const HIT_W = 0.86;   // collision box = 86% of the car's width…
const HIT_L = 0.92;   // …and 92% of its length (forgiving, never unfair)
const byZDesc = (a, b) => b.z - a.z;

export function createGame(assets) {
  const vcfg = CONFIG.view;
  const pcfg = CONFIG.player;
  const view = createView(vcfg);
  const road = createRoad(view, vcfg);
  const env = createEnvironment(view, assets, vcfg);
  const traffic = createTraffic(CONFIG.traffic, vcfg.laneWidth);
  const player = createPlayer(pcfg, vcfg.laneWidth);
  const scoring = createScoring(CONFIG.scoring);
  const rng = createRng(1);
  // The player's car: collision size (mutable — the garage can change car).
  const P = { w: VEHICLES.player.w, l: VEHICLES.player.l };
  let playerRec = null; // drawn sprite record (null → default coupe, white)

  const colors = {};
  for (const t of Object.keys(assets.vehicles)) colors[t] = assets.vehicles[t].colors;
  traffic.setColors(colors);

  const g = {
    view, player, traffic, scoring, env, assets,
    mode: 'attract',   // attract | run | crash | over
    dist: 0, prevDist: 0, runStartDist: 0,
    speed: pcfg.attractSpeed,
    runTime: 0,
    time: 0,
    crashT: 0,
    flash: 0,
    shake: 0,
    cam: { x: 0, y: 0, vx: 0, vy: 0 }, // collision camera kick (damped spring, CSS px)
    nearFlash: 0, nearSide: 0,
    seed: 1,
    showHitboxes: false,
    trafficEnabled: true, // debug/testing switch
    hooks: { nearMiss: null, crash: null, over: null, ghost: null, steer: null },
    result: null,
    // GHOST ability state (see CONFIG.ghost)
    ghost: {
      capacity: 1,   // storage: max charges held (unlocked through career progression)
      charges: 0,    // charges held now — every run starts with none
      energy: 0,     // genuine near misses toward the next charge (0 … need−1)
      need: 3,       // near misses needed for the next charge: 3, 4, 5 … (+1 per charge used)
      earned: 0,     // charges earned this run
      wasted: 0,     // cycles completed while storage was full (no charge stored)
      active: false,
      left: 0,       // seconds of immunity left
      grace: 0,      // seconds spent ghosted past the end while still inside a car
      relock: 0,     // seconds before another activation is accepted
      used: 0,
      burst: 0,      // start / end visual pulses (1 → 0)
      endBurst: 0,
    },
  };
  const ghcfg = CONFIG.ghost;
  const latHist = new Float32Array(10); // recent lateral positions for the ghost trail
  let histTick = 0;

  const speedAt = (t) => pcfg.startSpeed + (pcfg.maxSpeed - pcfg.startSpeed) * (1 - Math.exp(-t / pcfg.rampSec));
  const levelAt = (t) => 1 - Math.exp(-t / (pcfg.rampSec * 0.8));
  g.speedAt = speedAt;
  g.levelAt = levelAt;

  // ---------- Screen-dependent resources ----------
  let haze = null, vignette = null, iceEdge = null, limeL = null, limeR = null;
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  g.resize = (ctx, W, H) => {
    view.resize(W, H);
    road.resize(ctx);
    haze = ctx.createLinearGradient(0, 0, 0, H * 0.22);
    haze.addColorStop(0, 'rgba(8,9,10,0.55)');
    haze.addColorStop(1, 'rgba(8,9,10,0)');
    vignette = ctx.createLinearGradient(0, H * 0.84, 0, H);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.42)');
    iceEdge = ctx.createRadialGradient(W / 2, H * 0.62, Math.min(W, H) * 0.32, W / 2, H * 0.62, Math.max(W, H) * 0.75);
    iceEdge.addColorStop(0, 'rgba(111,227,255,0)');
    iceEdge.addColorStop(1, 'rgba(111,227,255,1)');
    limeL = ctx.createLinearGradient(0, 0, W * 0.22, 0);
    limeL.addColorStop(0, 'rgba(198,255,0,1)');
    limeL.addColorStop(1, 'rgba(198,255,0,0)');
    limeR = ctx.createLinearGradient(W, 0, W * 0.78, 0);
    limeR.addColorStop(0, 'rgba(198,255,0,1)');
    limeR.addColorStop(1, 'rgba(198,255,0,0)');
  };

  // ---------- Lifecycle ----------
  /**
   * keepRoad: the road, scenery and distance carry on exactly where they are
   * (pressing Play, restarting, returning to the menu). Without it — only at
   * boot — the world is built from scratch at distance 0.
   */
  function resetWorld(seed, keepRoad = false) {
    g.seed = seed >>> 0;
    rng.reseed(g.seed);
    if (!keepRoad) g.dist = g.prevDist = 0;
    g.runTime = 0;
    g.crashT = 0;
    g.flash = g.shake = g.nearFlash = 0;
    g.cam.x = g.cam.y = g.cam.vx = g.cam.vy = 0;
    g.result = null;
    const gh = g.ghost;
    // every run starts with CONFIG.ghost.startCharges (1); more are earned in the run
    gh.charges = Math.min(ghcfg.startCharges, gh.capacity);
    gh.energy = 0;
    gh.earned = gh.wasted = 0;
    gh.active = false;
    gh.left = gh.grace = gh.relock = gh.burst = gh.endBurst = 0;
    gh.used = 0;
    gh.need = needFor(0);
    latHist.fill(0);
    player.reset();
    scoring.reset();
    traffic.reset(rng);
    if (!keepRoad) env.reset(rng, 0);
  }

  let built = false;
  g.attract = (seed = 7) => {
    // The first time the world is built; afterwards (back to the menu) the
    // road keeps rolling from where it is — no jump back to the start.
    resetWorld(seed, built);
    built = true;
    g.mode = 'attract';
    g.speed = pcfg.attractSpeed;
  };

  g.startRun = (seed = (Math.random() * 2 ** 32) >>> 0) => {
    // The road and scenery carry on from the start screen (or the crash site):
    // nothing is rebuilt, so nothing jumps or flickers when a run begins.
    resetWorld(seed, built);
    built = true;
    g.prevDist = g.dist;
    g.runStartDist = g.dist;
    g.mode = 'run';
    g.speed = speedAt(0);
    // Unique id for this run, used to record its score exactly once.
    g.runStamp = Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  };

  // ---------- GHOST ----------
  /** Storage capacity from progression (1..maxCapacity). Never grants charges. */
  g.setGhostCapacity = (n) => {
    const cap = Math.max(1, Math.min(ghcfg.maxCapacity, Math.floor(n) || 1));
    g.ghost.capacity = cap;
    if (g.ghost.charges > cap) g.ghost.charges = cap;
  };

  /**
   * One unique near miss = one energy segment. The third completes the
   * cycle: exactly one charge is stored if there is room, and the meter
   * resets to 0 either way (full storage → nothing stored, no overflow).
   */
  const needFor = (used) => ghcfg.energyBase + ghcfg.energyStepPerUse * used;

  function addGhostEnergy() {
    const gh = g.ghost;
    gh.energy += 1;
    let evt = 'energy';
    if (gh.energy >= gh.need) {
      gh.energy = 0;
      if (gh.charges < gh.capacity) {
        gh.charges += 1;
        gh.earned += 1;
        evt = 'charge';
      } else {
        gh.wasted += 1;
        evt = 'full';
      }
    }
    if (g.hooks.ghost) g.hooks.ghost(evt);
  }

  /** Returns true if Ghost started. Only during an active run, never stacked. */
  g.activateGhost = () => {
    const gh = g.ghost;
    if (g.mode !== 'run' || gh.active || gh.charges <= 0 || gh.relock > 0) return false;
    gh.charges -= 1;
    gh.used += 1;
    gh.need = needFor(gh.used); // the next charge costs one more near miss
    gh.active = true;
    gh.left = ghcfg.durationSec;
    gh.grace = 0;
    gh.burst = 1;
    if (g.hooks.ghost) g.hooks.ghost('start');
    return true;
  };

  function insideAnyCar() {
    const cars = traffic.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (Math.abs(c.lat - player.lat) < (c.w * HIT_W + P.w * HIT_W) / 2 && Math.abs(c.z - g.dist) < (c.len * HIT_L + P.l * HIT_L) / 2) return true;
    }
    return false;
  }

  function updateGhost(dt) {
    const gh = g.ghost;
    if (gh.relock > 0) gh.relock = Math.max(0, gh.relock - dt);
    if (!gh.active) return;
    gh.left -= dt;
    if (gh.left > 0) return;
    gh.left = 0;
    // Never end inside a car: stay ghosted until clear, but only briefly.
    if (insideAnyCar() && gh.grace < ghcfg.maxGraceSec) {
      gh.grace += dt;
      return;
    }
    gh.active = false;
    gh.relock = ghcfg.relockSec;
    gh.endBurst = 1;
    if (g.hooks.ghost) g.hooks.ghost('end');
  }

  // ---------- Simulation ----------
  g.update = (dt, lanes) => {
    g.time += dt;
    g.prevDist = g.dist;
    if (g.flash > 0) g.flash = Math.max(0, g.flash - dt * 3.2);
    if (g.shake > 0) g.shake = Math.max(0, g.shake - dt * 2.4);
    {
      // Camera kick: a critically-damped-ish spring back to rest
      const c = g.cam;
      if (c.x || c.y || c.vx || c.vy) {
        c.vx += (-260 * c.x - 26 * c.vx) * dt;
        c.vy += (-260 * c.y - 26 * c.vy) * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        if (Math.abs(c.x) + Math.abs(c.y) < 0.05 && Math.abs(c.vx) + Math.abs(c.vy) < 0.5) c.x = c.y = c.vx = c.vy = 0;
      }
    }
    if (g.nearFlash > 0) g.nearFlash = Math.max(0, g.nearFlash - dt * 3.5);
    if (g.ghost.burst > 0) g.ghost.burst = Math.max(0, g.ghost.burst - dt * 2.6);
    if (g.ghost.endBurst > 0) g.ghost.endBurst = Math.max(0, g.ghost.endBurst - dt * 3.2);

    if (g.mode === 'over') {
      player.prevLat = player.lat;
      player.prevTilt = player.tilt;
      for (const c of traffic.cars) c.prevZ = c.z;
      return;
    }

    let wdt = dt; // world time step (slows down during the crash)
    if (g.mode === 'crash') {
      g.crashT += dt;
      const k = Math.max(0, 1 - g.crashT / CONFIG.crash.slowMoSec);
      wdt = dt * k * k;
      if (g.crashT >= CONFIG.crash.slowMoSec + 0.2) {
        g.mode = 'over';
        if (g.hooks.over) g.hooks.over(g.result);
        return;
      }
    }

    if (g.mode === 'run') {
      g.runTime += dt;
      g.speed = speedAt(g.runTime);
    }
    const metres = g.speed * wdt;
    g.dist += metres;

    if (g.mode === 'run') runTestDodge();
    player.update(wdt || dt * 0.0001, g.mode === 'run' ? lanes : null);
    env.update(g.dist);
    traffic.update(wdt, g.dist, g.runTime, levelAt(g.runTime), speedAt, P.l, g.mode === 'run' && g.trafficEnabled);

    if ((histTick = (histTick + 1) % 2) === 0) {
      latHist.copyWithin(1, 0);
      latHist[0] = player.lat;
    }
    if (g.mode !== 'run') return;
    scoring.update(dt, metres);
    updateGhost(dt);
    checkTraffic(dt);
  };

  // ---------- Near misses (Stage 2.3: strict) ----------
  // Every car is judged ONCE per encounter, from the real collision boxes
  // and their relative motion, sub-sampled between simulation steps:
  //
  //   longitudinal window  — when the two boxes overlap front-to-back
  //   lateral window       — when the two boxes overlap side-to-side
  //   collision            — both at the same time (crash, or Ghost pass-through)
  //   time margin          — the gap in time between the two windows: how much
  //                          later (or earlier) the swerve would have hit
  //   closest approach     — smallest distance between the two boxes
  //
  // A GENUINE near miss: you were on a collision course with this car (its
  // lateral window touched yours), escaped (or cut in) with a time margin of
  // at most nearMiss.maxMarginSec, and the boxes passed within
  // nearMiss.maxGapM of each other — without touching. Ordinary passes and
  // side-by-side close passes are never on a collision course: no reward.
  const NM = CONFIG.nearMiss;
  const SUB = 4; // sub-samples per step for the closest approach
  g.lastEncounter = null;
  g.encounters = { near: 0, close: 0, pass: 0, collision: 0 };

  function boxGap(gx, gz) {
    if (gx > 0 && gz > 0) return Math.hypot(gx, gz);
    return Math.max(gx, gz); // ≤ 0 means touching/overlapping
  }

  function checkTraffic(dt) {
    const pw = P.w, pl = P.l;
    const cars = traffic.cars;
    const t1 = g.runTime, t0 = t1 - dt;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const Lh = ((c.len + pl) / 2) * HIT_L;
      const Wh = ((c.w + pw) / 2) * HIT_W;
      const d = c.z - g.dist;
      const dPrev = c.prevZ - g.prevDist;
      const gx = Math.abs(c.lat - player.lat) - Wh;
      const gxPrev = Math.abs(c.lat - player.prevLat) - Wh;
      const gz = Math.abs(d) - Lh;
      const gzPrev = Math.abs(dPrev) - Lh;
      const rel = g.speed - c.v;
      const enc = c.enc || (c.enc = { latIn: gxPrev <= 0, latExit: -1, latEnter: -1, zIn: false, zStart: -1, zEnd: -1, margin: Infinity, gap: Infinity, done: false });

      // Collision (forgiving boxes) — ignored while ghosted
      if (gx < 0 && gz < 0) {
        if (g.ghost.active) {
          c.ghosted = true; // passed through it: no near-miss reward for this car
        } else {
          enc.done = true;
          g.encounters.collision++;
          g.lastEncounter = { verdict: 'collision', margin: 0, gap: 0 };
          crash(c);
          return;
        }
      }
      // While immune, nothing near this car can count (risk-free).
      if (g.ghost.active && !ghcfg.nearMissDuringGhost && gz < 2 + Math.max(0, rel) * 0.35) c.ghosted = true;

      if (!enc.done) {
        // closest approach, sub-sampled along the step
        for (let k = 1; k <= SUB; k++) {
          const f = k / SUB;
          const gg = boxGap(gxPrev + (gx - gxPrev) * f, Math.abs(dPrev + (d - dPrev) * f) - Lh);
          if (gg < enc.gap) enc.gap = gg;
        }
        // lateral window edges (interpolated crossing times)
        const latIn = gx <= 0;
        if (latIn !== enc.latIn) {
          const tc = t0 + dt * (gxPrev / (gxPrev - gx || 1e-9));
          if (latIn) {
            enc.latEnter = tc;
            if (enc.zEnd >= 0 && !enc.zIn) enc.margin = Math.min(enc.margin, tc - enc.zEnd); // cut in just behind/after it
          } else enc.latExit = tc;
          enc.latIn = latIn;
        }
        // longitudinal window edges
        const zIn = gz <= 0;
        if (zIn !== enc.zIn) {
          const tc = t0 + dt * (gzPrev / (gzPrev - gz || 1e-9));
          if (zIn) {
            enc.zStart = tc;
            if (enc.latExit >= 0 && !enc.latIn) enc.margin = Math.min(enc.margin, tc - enc.latExit); // escaped just in time
          } else enc.zEnd = tc;
          enc.zIn = zIn;
        }
      }

      // Pass-by sound cue, timed so the whoosh peaks as the car goes by
      if (!c.whooshed && rel > 2 && d - c.len / 2 < rel * 0.22 + pl / 2) {
        c.whooshed = true;
        if (g.hooks.pass) g.hooks.pass(c.lat - player.lat, rel);
      }

      // Judge once: after the car is behind and a cut-in could no longer count.
      if (!enc.done && enc.zEnd >= 0 && !enc.zIn && t1 - enc.zEnd > NM.maxMarginSec) {
        enc.done = true;
        c.passed = true;
        const genuine = enc.margin <= NM.maxMarginSec && enc.gap > 0 && enc.gap <= NM.maxGapM;
        const verdict = c.ghosted ? 'ghosted' : genuine ? 'near'
          : (enc.margin <= 0.5 || enc.gap <= NM.maxGapM) ? 'close' : 'pass';
        g.lastEncounter = { verdict, margin: +enc.margin.toFixed(3), gap: +enc.gap.toFixed(3), type: c.type };
        if (verdict !== 'ghosted') g.encounters[verdict]++;
        if (verdict === 'near') {
          const pts = scoring.nearMiss();
          g.nearFlash = 1;
          g.nearSide = c.lat < player.lat ? -1 : 1;
          g.cam.vx -= g.nearSide * (reduceMotion ? 0 : 30); // a lean away from the car
          if (g.hooks.nearMiss) g.hooks.nearMiss(pts, scoring.combo, c.lat, g.lastEncounter);
          addGhostEnergy();
        }
      }
    }
  }

  // Test helper (used by the automated tests, ?debug=1 only via main.js):
  // swerve away from car `id` once its time-to-contact drops to `ttc` seconds —
  // a perfectly timed player, so the strict detection can be checked exactly.
  g.testDodge = null;

  /**
   * Garage (Stage 2.5): drive a different car. `rec` from assets.loadPlayer;
   * `car` from CONFIG GARAGE ({ w, l, laneChangeSec }). Only between runs.
   */
  g.setPlayerCar = (rec, car) => {
    playerRec = rec;
    P.w = car.w;
    P.l = car.l;
    player.laneChangeSec = car.laneChangeSec;
    g.playerCar = car;
  };
  g.player = player;
  // lane-change / road-edge feedback (sound, vibration) — runs only
  player.onSteer = (dir, moved) => { if (g.mode === 'run' && g.hooks.steer) g.hooks.steer(dir, moved); };
  g.P = P;
  function runTestDodge() {
    const td = g.testDodge;
    if (!td) return;
    const c = traffic.cars.find((x) => x.id === td.id);
    if (!c) { g.testDodge = null; return; }
    const Lh = ((c.len + P.l) / 2) * HIT_L;
    const rel = g.speed - c.v;
    const ttc = (c.z - g.dist - Lh) / Math.max(rel, 0.01);
    if (ttc <= td.ttc) {
      const dir = td.dir || (player.lane > 0 ? -1 : 1);
      player.steer(dir);
      g.testDodge = null;
    }
  }

  function crash(car) {
    g.mode = 'crash';
    g.crashT = 0;
    g.flash = 1;
    g.shake = 1;
    {
      // Directional kick: pushed away from the car that was hit, and back
      const k = (reduceMotion ? 0.35 : 1) * CONFIG.crash.shakePx;
      const side = car.lat < player.lat ? 1 : car.lat > player.lat ? -1 : 0;
      g.cam.vx = side * k * 38;
      g.cam.vy = k * 30;
    }
    g.crashCar = car;
    player.tilt = (car.lat < player.lat ? 1 : -1) * 0.22;
    g.result = {
      score: scoring.score,
      distance: Math.floor(g.dist - g.runStartDist), // metres of THIS run (not the menu's scenery drift)
      nearMisses: scoring.nearMisses,
      bestCombo: scoring.bestCombo,
      time: g.runTime,
      ghostsUsed: g.ghost.used,
      ghostsEarned: g.ghost.earned,
    };
    g.result.runId = g.runStamp;
    if (g.hooks.crash) g.hooks.crash(g.result);
  }

  // ---------- Drawing ----------
  // Vehicles keep more of their length into the distance than a strict
  // pinhole camera would give (p^1.4 instead of p^2) — closer to the
  // reference camera. At the player's depth (p = 1) it is exact, so what
  // you see always matches the collision boxes where collisions happen.
  //
  // Stage 2.2 sprites are 3D renders seen from the camera's elevation:
  // horizontally 1 sprite metre = 1 metre; vertically 1 sprite metre =
  // 1/sin(elevation) metres of road, so the car's ground footprint lands
  // exactly on its collision box. The anchor (axM, ayM) is the car's
  // ground centre; roof, rear and mirrors rise above it as they should.
  const LEN_EXP = 1.4;
  function drawVehicle(ctx, rec, sprite, lat, d, tilt) {
    const K = view.K;
    const p = K / (K + d);
    const x = view.W * 0.5 + lat * view.pxPerM * p;
    const yc = view.y(d);
    const sx = view.pxPerM * p;
    const sy = (((view.Yp - view.Yh) / K) / assets.sinElev) * Math.pow(p, LEN_EXP);
    const w = rec.wM * sx;
    const h = rec.hM * sy;
    const ox = rec.axM * sx;
    const oy = rec.ayM * sy;
    if (tilt) {
      ctx.save();
      ctx.translate(x, yc);
      ctx.rotate(tilt);
      ctx.drawImage(sprite, -ox, -oy, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(sprite, x - ox, yc - oy, w, h);
    }
  }

  // Ground shadow rendered with the car (sun shadow + contact shadow),
  // drawn for every vehicle before any vehicle so cars never shade a car
  // that is in front of them.
  function drawShadow(ctx, rec, lat, d, k = 1) {
    ctx.globalAlpha = 0.82 * k;
    drawVehicle(ctx, rec.shadow, rec.shadow.img, lat, d, 0);
  }

  function hitbox(ctx, lat, d, w, l, color) {
    const x0 = view.x(lat - (w * HIT_W) / 2, d);
    const x1 = view.x(lat + (w * HIT_W) / 2, d);
    const y0 = view.y(d + (l * HIT_L) / 2);
    const y1 = view.y(d - (l * HIT_L) / 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }

  g.render = (ctx, alpha) => {
    const rDist = g.prevDist + (g.dist - g.prevDist) * alpha;
    const pLat = player.prevLat + (player.lat - player.prevLat) * alpha;
    const pTilt = player.prevTilt + (player.tilt - player.prevTilt) * alpha;
    const cars = traffic.cars;
    const dTop = view.dTop + 6;

    ctx.save();
    if (g.cam.x || g.cam.y) ctx.translate(g.cam.x, g.cam.y);

    env.renderGround(ctx, rDist, g.time);
    road.render(ctx, rDist);
    env.renderShadows(ctx, rDist);
    env.renderRails(ctx, rDist);
    env.renderObjects(ctx, rDist);

    cars.sort(byZDesc);

    // Shadows under every vehicle
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const d = c.prevZ + (c.z - c.prevZ) * alpha - rDist;
      if (d > dTop) continue;
      drawShadow(ctx, assets.vehicles[c.type], c.lat, d);
    }
    drawShadow(ctx, playerRec || assets.vehicles.player, pLat, 0, g.ghost.active ? 0.3 : 1);
    ctx.globalAlpha = 1;

    // Vehicles far → near, player at its depth
    let playerDrawn = false;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const d = c.prevZ + (c.z - c.prevZ) * alpha - rDist;
      if (!playerDrawn && d < 0) { drawPlayer(ctx, pLat, pTilt); playerDrawn = true; }
      if (d > dTop) continue;
      const rec = assets.vehicles[c.type];
      drawVehicle(ctx, rec, rec.sprites[c.color], c.lat, d, 0);
    }
    if (!playerDrawn) drawPlayer(ctx, pLat, pTilt);

    if (g.showHitboxes) {
      for (const c of cars) hitbox(ctx, c.lat, c.z - rDist, c.w, c.len, '#ff3b30');
      hitbox(ctx, pLat, 0, P.w, P.l, '#c6ff00');
    }

    drawSpeedLines(ctx, rDist);

    // Atmosphere: soft haze at the far end, gentle darkening at the bottom
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, view.W, view.H * 0.22);
    ctx.fillStyle = vignette;
    ctx.fillRect(0, view.H * 0.84, view.W, view.H * 0.16);

    ctx.restore();

    if (g.flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${(g.flash * 0.5).toFixed(3)})`;
      ctx.fillRect(0, 0, view.W, view.H);
    }
    // Genuine near miss: a brief lime glow on the side the car passed
    if (g.nearFlash > 0 && limeL) {
      ctx.globalAlpha = g.nearFlash * g.nearFlash * 0.2;
      ctx.fillStyle = g.nearSide < 0 ? limeL : limeR;
      ctx.fillRect(g.nearSide < 0 ? 0 : view.W * 0.78, 0, view.W * 0.22, view.H);
      ctx.globalAlpha = 1;
    }
    // GHOST start: a brief ice-blue glow from the screen edges
    const gb = g.ghost.burst;
    if (gb > 0 && iceEdge) {
      ctx.globalAlpha = gb * 0.22;
      ctx.fillStyle = iceEdge;
      ctx.fillRect(0, 0, view.W, view.H);
      ctx.globalAlpha = 1;
    }
  };

  // Speed lines: faint streaks over the roadside, anchored to the world so
  // they rush past in perspective. Only above ~140 km/h, and always subtle.
  function drawSpeedLines(ctx, rDist) {
    if (g.mode !== 'run') return;
    const k = (g.speed - 38) / (pcfg.maxSpeed - 38);
    if (k <= 0) return;
    const SEG = 9;
    const z0 = Math.floor((rDist + view.dBottom) / SEG);
    const z1 = Math.ceil((rDist + view.dTop * 0.7) / SEG);
    ctx.strokeStyle = 'rgba(255,255,255,1)';
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = Math.min(1, k) * 0.3;
    ctx.beginPath();
    for (let i = z0; i <= z1; i++) {
      for (let s = -1; s <= 1; s += 2) {
        const h = ((i * 73 + (s + 1) * 37) % 101) / 101;
        if (h > 0.55) continue;
        const lat = s * (view.roadHalf + 0.9 + h * 6.5);
        const za = i * SEG + h * 4 - rDist;
        const zb = za + 4 + h * 5;
        ctx.moveTo(view.x(lat, za), view.y(za));
        ctx.lineTo(view.x(lat, zb), view.y(zb));
      }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawPlayer(ctx, lat, tilt) {
    const rec = playerRec || assets.vehicles.player;
    const sprite = playerRec ? playerRec.sprites.current : rec.sprites.white;
    // Motion streaks behind the car (length grows with speed)
    if (g.mode === 'run' || g.mode === 'attract') {
      const norm = (g.speed - pcfg.attractSpeed) / (pcfg.maxSpeed - pcfg.attractSpeed);
      const len = view.H * (0.05 + 0.11 * Math.max(0, norm));
      const yRear = view.y(-P.l / 2 + 0.2);
      ctx.globalAlpha = 0.32;
      for (let i = -2; i <= 2; i++) {
        const jitter = Math.sin(g.time * 37 + i * 1.7) * 0.06;
        const x = view.x(lat + i * 0.34 + jitter, -P.l / 2);
        ctx.drawImage(assets.streak, x - 0.8, yRear, 1.6, len * (0.7 + 0.3 * Math.abs(Math.sin(i * 2.1))));
      }
      ctx.globalAlpha = 1;
    }
    const gh = g.ghost;
    if (gh.active) {
      // Ghost trail: fading copies stream back from the car
      for (let k = 1; k <= 3; k++) {
        ctx.globalAlpha = 0.18 / k;
        drawVehicle(ctx, rec, sprite, latHist[k * 2] || lat, -k * 1.1, tilt);
      }
      // Ice-blue aura (additive), gently pulsing
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.4 + 0.12 * Math.sin(g.time * 10);
      drawVehicle(ctx, rec.glowRec, rec.glow, lat, 0, tilt);
      ctx.globalCompositeOperation = 'source-over';
      // Semi-transparent body; flickers near the end so it never surprises
      const warning = gh.grace > 0 || gh.left < ghcfg.warnSec;
      ctx.globalAlpha = warning && Math.floor(g.time * 14) % 2 === 0 ? 0.85 : 0.55;
      drawVehicle(ctx, rec, sprite, lat, 0, tilt);
      ctx.globalAlpha = 1;
    } else {
      drawVehicle(ctx, rec, sprite, lat, 0, tilt);
    }
    // Start / end pulses: an expanding ice-blue ring around the car
    if (gh.burst > 0 || gh.endBurst > 0) {
      const start = gh.burst > 0;
      const b = start ? gh.burst : gh.endBurst;
      const grow = 1 - b;
      const rx = (P.w / 2 + 0.5 + grow * (start ? 2.6 : 1.4)) * view.pxPerM;
      const ry = rx * 1.75 * ((view.Yp - view.Yh) / (view.K * view.pxPerM));
      ctx.beginPath();
      ctx.ellipse(view.x(lat, 0), view.Yp, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = start ? 'rgba(111,227,255,' + (b * 0.9).toFixed(3) + ')' : 'rgba(220,248,255,' + (b * 0.7).toFixed(3) + ')';
      ctx.lineWidth = start ? 3 : 2;
      ctx.stroke();
    }
    // Near-miss accent: a brief lime line along the passing side
    if (g.nearFlash > 0) {
      const xSide = view.x(lat + g.nearSide * (P.w / 2 + 0.25), 0);
      const y0 = view.y(P.l / 2);
      const y1 = view.y(-P.l / 2);
      ctx.fillStyle = `rgba(198,255,0,${(g.nearFlash * 0.85).toFixed(3)})`;
      ctx.fillRect(xSide - 1.5, y0, 3, y1 - y0);
      // air rushing past on that side
      const f = g.nearFlash;
      ctx.fillStyle = `rgba(255,255,255,${(f * 0.42).toFixed(3)})`;
      for (let i = 0; i < 3; i++) {
        const xs = view.x(lat + g.nearSide * (P.w / 2 + 0.55 + i * 0.32), 0);
        const len = (y1 - y0) * (0.5 + 0.25 * i) * (0.6 + 0.8 * (1 - f));
        ctx.fillRect(xs - 0.6, y0 + (y1 - y0) * (0.15 * i) + (1 - f) * 40, 1.2, len);
      }
    }
  }

  return g;
}
