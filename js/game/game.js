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
  const P = VEHICLES.player;

  const colors = {};
  for (const t of Object.keys(assets.vehicles)) colors[t] = assets.vehicles[t].colors;
  traffic.setColors(colors);

  const g = {
    view, player, traffic, scoring, env, assets,
    mode: 'attract',   // attract | run | crash | over
    dist: 0, prevDist: 0,
    speed: pcfg.attractSpeed,
    runTime: 0,
    time: 0,
    crashT: 0,
    flash: 0,
    shake: 0,
    nearFlash: 0, nearSide: 0,
    seed: 1,
    showHitboxes: false,
    trafficEnabled: true, // debug/testing switch
    hooks: { nearMiss: null, crash: null, over: null, phase: null },
    result: null,
    // PHASE ability state (see CONFIG.phase)
    phase: {
      capacity: 1,   // charges per run (unlocked through career progression)
      charges: 1,    // charges left this run
      active: false,
      left: 0,       // seconds of immunity left
      grace: 0,      // seconds spent ghosted past the end while still inside a car
      relock: 0,     // seconds before another activation is accepted
      used: 0,
      burst: 0,      // start / end visual pulses (1 → 0)
      endBurst: 0,
    },
  };
  const phcfg = CONFIG.phase;
  const latHist = new Float32Array(10); // recent lateral positions for the ghost trail
  let histTick = 0;

  const speedAt = (t) => pcfg.startSpeed + (pcfg.maxSpeed - pcfg.startSpeed) * (1 - Math.exp(-t / pcfg.rampSec));
  const levelAt = (t) => 1 - Math.exp(-t / (pcfg.rampSec * 0.8));
  g.speedAt = speedAt;
  g.levelAt = levelAt;

  // ---------- Screen-dependent resources ----------
  let haze = null, vignette = null;
  g.resize = (ctx, W, H) => {
    view.resize(W, H);
    road.resize(ctx);
    haze = ctx.createLinearGradient(0, 0, 0, H * 0.22);
    haze.addColorStop(0, 'rgba(8,9,10,0.55)');
    haze.addColorStop(1, 'rgba(8,9,10,0)');
    vignette = ctx.createLinearGradient(0, H * 0.84, 0, H);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.42)');
  };

  // ---------- Lifecycle ----------
  function resetWorld(seed) {
    g.seed = seed >>> 0;
    rng.reseed(g.seed);
    g.dist = g.prevDist = 0;
    g.runTime = 0;
    g.crashT = 0;
    g.flash = g.shake = g.nearFlash = 0;
    g.result = null;
    const ph = g.phase;
    ph.charges = ph.capacity;
    ph.active = false;
    ph.left = ph.grace = ph.relock = ph.burst = ph.endBurst = 0;
    ph.used = 0;
    latHist.fill(0);
    player.reset();
    scoring.reset();
    traffic.reset(rng);
    env.reset(rng, 0);
  }

  g.attract = (seed = 7) => {
    resetWorld(seed);
    g.mode = 'attract';
    g.speed = pcfg.attractSpeed;
  };

  g.startRun = (seed = (Math.random() * 2 ** 32) >>> 0) => {
    // Keep the scenery travelling from where the start screen was.
    const keepDist = g.mode === 'attract' ? g.dist : 0;
    resetWorld(seed);
    g.dist = g.prevDist = keepDist;
    env.reset(rng, keepDist);
    g.mode = 'run';
    g.speed = speedAt(0);
    // Unique id for this run, used to record its score exactly once.
    g.runStamp = Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  };

  // ---------- PHASE ----------
  /** Charges per run, from progression. Never above the hard cap. */
  g.setPhaseCapacity = (n) => {
    const cap = Math.max(1, Math.min(phcfg.maxCapacity, Math.floor(n) || 1));
    g.phase.capacity = cap;
    if (g.mode !== 'run') g.phase.charges = cap;
  };

  /** Returns true if Phase started. Only during an active run, never stacked. */
  g.activatePhase = () => {
    const ph = g.phase;
    if (g.mode !== 'run' || ph.active || ph.charges <= 0 || ph.relock > 0) return false;
    ph.charges -= 1;
    ph.used += 1;
    ph.active = true;
    ph.left = phcfg.durationSec;
    ph.grace = 0;
    ph.burst = 1;
    if (g.hooks.phase) g.hooks.phase('start');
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

  function updatePhase(dt) {
    const ph = g.phase;
    if (ph.relock > 0) ph.relock = Math.max(0, ph.relock - dt);
    if (!ph.active) return;
    ph.left -= dt;
    if (ph.left > 0) return;
    ph.left = 0;
    // Never end inside a car: stay ghosted until clear, but only briefly.
    if (insideAnyCar() && ph.grace < phcfg.maxGraceSec) {
      ph.grace += dt;
      return;
    }
    ph.active = false;
    ph.relock = phcfg.relockSec;
    ph.endBurst = 1;
    if (g.hooks.phase) g.hooks.phase('end');
  }

  // ---------- Simulation ----------
  g.update = (dt, lanes) => {
    g.time += dt;
    g.prevDist = g.dist;
    if (g.flash > 0) g.flash = Math.max(0, g.flash - dt * 3.2);
    if (g.shake > 0) g.shake = Math.max(0, g.shake - dt * 2.4);
    if (g.nearFlash > 0) g.nearFlash = Math.max(0, g.nearFlash - dt * 3.5);
    if (g.phase.burst > 0) g.phase.burst = Math.max(0, g.phase.burst - dt * 2.6);
    if (g.phase.endBurst > 0) g.phase.endBurst = Math.max(0, g.phase.endBurst - dt * 3.2);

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

    player.update(wdt || dt * 0.0001, g.mode === 'run' ? lanes : null);
    env.update(g.dist);
    traffic.update(wdt, g.dist, g.runTime, levelAt(g.runTime), speedAt, P.l, g.mode === 'run' && g.trafficEnabled);

    if ((histTick = (histTick + 1) % 2) === 0) {
      latHist.copyWithin(1, 0);
      latHist[0] = player.lat;
    }
    if (g.mode !== 'run') return;
    scoring.update(dt, metres);
    updatePhase(dt);
    checkTraffic();
  };

  function checkTraffic() {
    const sc = CONFIG.scoring;
    const pw = P.w, pl = P.l;
    const cars = traffic.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const d = c.z - g.dist;
      const dLat = Math.abs(c.lat - player.lat);
      // Collision (forgiving boxes) — ignored while phased
      if (dLat < (c.w * HIT_W + pw * HIT_W) / 2 && Math.abs(d) < (c.len * HIT_L + pl * HIT_L) / 2) {
        if (g.phase.active) {
          c.phased = true; // passed through it: no near-miss reward for this car
        } else {
          crash(c);
          return;
        }
      }
      const fullLatOverlap = dLat < (c.w + pw) / 2;
      // Close call: you were heading straight for it moments before impact
      const gapAhead = d - c.len / 2 - pl / 2;
      const rel = g.speed - c.v;
      if (!c.threat && fullLatOverlap && gapAhead > 0 && gapAhead < Math.max(sc.threatMinMetres, rel * sc.threatSec)) {
        c.threat = true;
      }
      // Close pass: alongside with very little space between the cars
      if (Math.abs(d) < (c.len + pl) / 2 && dLat - (c.w + pw) / 2 < sc.closePassGap) c.close = true;
      // Passed safely
      if (!c.passed && d + c.len / 2 < -pl / 2) {
        c.passed = true;
        if ((c.threat || c.close) && !c.phased) {
          const pts = scoring.nearMiss();
          g.nearFlash = 1;
          g.nearSide = c.lat < player.lat ? -1 : 1;
          if (g.hooks.nearMiss) g.hooks.nearMiss(pts, scoring.combo, c.lat);
        }
      }
    }
  }

  function crash(car) {
    g.mode = 'crash';
    g.crashT = 0;
    g.flash = 1;
    g.shake = 1;
    g.crashCar = car;
    player.tilt = (car.lat < player.lat ? 1 : -1) * 0.22;
    g.result = {
      score: scoring.score,
      distance: Math.floor(g.dist),
      nearMisses: scoring.nearMisses,
      bestCombo: scoring.bestCombo,
      time: g.runTime,
      phasesUsed: g.phase.used,
    };
    g.result.runId = g.runStamp;
    if (g.hooks.crash) g.hooks.crash(g.result);
  }

  // ---------- Drawing ----------
  // Vehicles keep more of their length into the distance than a strict
  // pinhole camera would give (p^1.4 instead of p^2) — closer to the
  // reference camera. At the player's depth (p = 1) it is exact, so what
  // you see always matches the collision boxes where collisions happen.
  const LEN_EXP = 1.4;
  function drawVehicle(ctx, rec, sprite, lat, d, tilt) {
    const K = view.K;
    const p = K / (K + d);
    const x = view.W * 0.5 + lat * view.pxPerM * p;
    const yc = view.y(d);
    const h = rec.lM * ((view.Yp - view.Yh) / K) * Math.pow(p, LEN_EXP);
    const yF = yc - h / 2;
    const yB = yc + h / 2;
    const w = rec.wM * view.pxPerM * p;
    if (tilt) {
      ctx.save();
      ctx.translate(x, (yF + yB) / 2);
      ctx.rotate(tilt);
      ctx.drawImage(sprite, -w / 2, -h / 2, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(sprite, x - w / 2, yF, w, h);
    }
  }

  // Two layers ground each vehicle: a tight, dark contact shadow right
  // under the body and a soft car-shaped sun shadow cast to the lower right.
  function drawShadow(ctx, rec, lat, d, k = 1) {
    const K = view.K;
    const ky = (view.Yp - view.Yh) / K;
    let s = rec.contact;
    let p = K / (K + d);
    let h = s.lM * ky * Math.pow(p, LEN_EXP);
    let w = s.wM * view.pxPerM * p;
    ctx.globalAlpha = 0.55 * k;
    ctx.drawImage(s.img, view.W * 0.5 + lat * view.pxPerM * p - w / 2, view.y(d) - h / 2, w, h);
    s = rec.shadow;
    const dd = d - 0.35;
    p = K / (K + dd);
    h = s.lM * ky * Math.pow(p, LEN_EXP);
    w = s.wM * view.pxPerM * p;
    ctx.globalAlpha = 0.34 * k;
    ctx.drawImage(s.img, view.W * 0.5 + (lat + 0.32) * view.pxPerM * p - w / 2, view.y(dd) - h / 2, w, h);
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
    if (g.shake > 0) {
      const s = g.shake * g.shake * CONFIG.crash.shakePx;
      ctx.translate(Math.sin(g.time * 93) * s, Math.cos(g.time * 71) * s * 0.6);
    }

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
    drawShadow(ctx, assets.vehicles.player, pLat, 0, g.phase.active ? 0.3 : 1);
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
  };

  function drawPlayer(ctx, lat, tilt) {
    const rec = assets.vehicles.player;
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
    const ph = g.phase;
    if (ph.active) {
      // Ghost trail: fading copies stream back from the car
      for (let k = 1; k <= 3; k++) {
        ctx.globalAlpha = 0.18 / k;
        drawVehicle(ctx, rec, rec.sprites.white, latHist[k * 2] || lat, -k * 1.1, tilt);
      }
      // Ice-blue aura (additive), gently pulsing
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.4 + 0.12 * Math.sin(g.time * 10);
      drawVehicle(ctx, rec.glowRec, rec.glow, lat, 0, tilt);
      ctx.globalCompositeOperation = 'source-over';
      // Semi-transparent body; flickers near the end so it never surprises
      const warning = ph.grace > 0 || ph.left < phcfg.warnSec;
      ctx.globalAlpha = warning && Math.floor(g.time * 14) % 2 === 0 ? 0.85 : 0.55;
      drawVehicle(ctx, rec, rec.sprites.white, lat, 0, tilt);
      ctx.globalAlpha = 1;
    } else {
      drawVehicle(ctx, rec, rec.sprites.white, lat, 0, tilt);
    }
    // Start / end pulses: an expanding ice-blue ring around the car
    if (ph.burst > 0 || ph.endBurst > 0) {
      const start = ph.burst > 0;
      const b = start ? ph.burst : ph.endBurst;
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
    }
  }

  return g;
}
