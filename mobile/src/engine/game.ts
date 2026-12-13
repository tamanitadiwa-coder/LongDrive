// LongDrive — the game simulation (no drawing). Port of the simulation half
// of js/game/game.js: modes (attract → run → crash → over), the speed and
// difficulty curves, scenery and traffic updates, strict near misses
// measured between the real collision boxes, the combo score, Ghost
// (charging, storage, grace, relock), crashes with slow motion, the camera
// kick, and the run result the server checks. Same order of operations and
// random draws as the browser game: tests/mobile_engine_test.mjs replays
// seeded runs through both and requires identical results.
import { CONFIG, PAINT, VEHICLES } from './config.generated.ts';
import { createRng } from './rng.ts';
import { createView, type View } from './view.ts';
import { createEnvironment, type Environment } from './environment.ts';
import { createTraffic, type Car, type Traffic } from './traffic.ts';
import { createPlayer, type LaneSource, type Player } from './player.ts';
import { createScoring, type Scoring } from './scoring.ts';

export const HIT_W = 0.86; // collision box = 86% of the car's width…
export const HIT_L = 0.92; // …and 92% of its length (forgiving, never unfair)

export type Mode = 'attract' | 'run' | 'crash' | 'over';
export type GhostEvent = 'energy' | 'charge' | 'full' | 'start' | 'end';
export interface RunResult {
  score: number; distance: number; nearMisses: number; bestCombo: number; time: number;
  ghostsUsed: number; ghostsEarned: number; runId: string;
}
export interface Verdict { verdict: 'collision' | 'near' | 'close' | 'pass' | 'ghosted'; margin: number; gap: number; type?: string }
export interface GhostState {
  capacity: number; charges: number; energy: number; need: number; earned: number; wasted: number;
  active: boolean; left: number; grace: number; relock: number; used: number; burst: number; endBurst: number;
}
export interface Hooks {
  nearMiss: ((pts: number, combo: number, lat: number, v: Verdict) => void) | null;
  crash: ((r: RunResult) => void) | null;
  over: ((r: RunResult) => void) | null;
  ghost: ((e: GhostEvent) => void) | null;
  steer: ((dir: number, moved: boolean) => void) | null;
  pass: ((side: number, rel: number) => void) | null;
}

/** Paint lists per traffic type, exactly as the browser game derives them from its assets. */
export function trafficColors(): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  for (const [t, spec] of Object.entries(VEHICLES) as [string, { colors?: string | readonly string[] }][]) {
    out[t] = t === 'player' ? ['white'] : spec.colors === 'all' ? Object.keys(PAINT) : (spec.colors as readonly string[]);
  }
  return out;
}

export interface Game {
  view: View; player: Player; traffic: Traffic; scoring: Scoring; env: Environment;
  mode: Mode; dist: number; prevDist: number; runStartDist: number; speed: number; runTime: number; time: number;
  crashT: number; flash: number; shake: number; cam: { x: number; y: number; vx: number; vy: number };
  nearFlash: number; nearSide: number; seed: number; trafficEnabled: boolean; reduceMotion: boolean;
  hooks: Hooks; result: RunResult | null; ghost: GhostState; runStamp: string;
  lastEncounter: Verdict | null; encounters: { near: number; close: number; pass: number; collision: number };
  crashCar: Car | null; P: { w: number; l: number }; latHist: Float32Array;
  speedAt(t: number): number; levelAt(t: number): number;
  /** True once the world (zones, scenery) has been built. */
  readonly built: boolean;
  attract(seed?: number): void;
  startRun(seed?: number, stamp?: string): void;
  setGhostCapacity(n: number): void;
  activateGhost(): boolean;
  setPlayerCar(car: { w: number; l: number; laneChangeSec: number }): void;
  update(dt: number, lanes: LaneSource | null): void;
}

/** `view` overrides only change the camera framing (the menu shows the car higher); play uses the browser game's view. */
export function createGame(framing: Partial<Record<keyof typeof CONFIG.view, number>> = {}): Game {
  const vcfg = { ...CONFIG.view, ...framing };
  const pcfg = CONFIG.player;
  const ghcfg = CONFIG.ghost;
  const NM = CONFIG.nearMiss;
  const view = createView(vcfg);
  const env = createEnvironment(view);
  const traffic = createTraffic(CONFIG.traffic, vcfg.laneWidth);
  const player = createPlayer(pcfg, vcfg.laneWidth);
  const scoring = createScoring(CONFIG.scoring);
  const rng = createRng(1);
  const P = { w: VEHICLES.player.w as number, l: VEHICLES.player.l as number };
  traffic.setColors(trafficColors());

  const speedAt = (t: number) => pcfg.startSpeed + (pcfg.maxSpeed - pcfg.startSpeed) * (1 - Math.exp(-t / pcfg.rampSec));
  const levelAt = (t: number) => 1 - Math.exp(-t / (pcfg.rampSec * 0.8));
  const needFor = (used: number) => ghcfg.energyBase + ghcfg.energyStepPerUse * used;
  const latHist = new Float32Array(10);
  let histTick = 0;
  let built = false;

  const g: Game = {
    view, player, traffic, scoring, env,
    mode: 'attract', dist: 0, prevDist: 0, runStartDist: 0, speed: pcfg.attractSpeed, runTime: 0, time: 0,
    crashT: 0, flash: 0, shake: 0, cam: { x: 0, y: 0, vx: 0, vy: 0 }, nearFlash: 0, nearSide: 0,
    seed: 1, trafficEnabled: true, reduceMotion: false,
    hooks: { nearMiss: null, crash: null, over: null, ghost: null, steer: null, pass: null },
    result: null, runStamp: '',
    ghost: { capacity: 1, charges: 0, energy: 0, need: 3, earned: 0, wasted: 0, active: false, left: 0, grace: 0, relock: 0, used: 0, burst: 0, endBurst: 0 },
    lastEncounter: null, encounters: { near: 0, close: 0, pass: 0, collision: 0 }, crashCar: null, P, latHist,
    speedAt, levelAt,
    get built() { return built; },
    attract(seed = 7) {
      resetWorld(seed, built);
      built = true;
      g.mode = 'attract';
      g.speed = pcfg.attractSpeed;
    },
    startRun(seed = (Math.random() * 2 ** 32) >>> 0, stamp) {
      resetWorld(seed, built);
      built = true;
      g.prevDist = g.dist;
      g.runStartDist = g.dist;
      g.mode = 'run';
      g.speed = speedAt(0);
      // The run id carries its start time (base 36): the server reads it.
      g.runStamp = stamp ?? Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
    },
    setGhostCapacity(n) {
      const cap = Math.max(1, Math.min(ghcfg.maxCapacity, Math.floor(n) || 1));
      g.ghost.capacity = cap;
      if (g.ghost.charges > cap) g.ghost.charges = cap;
    },
    activateGhost() {
      const gh = g.ghost;
      if (g.mode !== 'run' || gh.active || gh.charges <= 0 || gh.relock > 0) return false;
      gh.charges -= 1;
      gh.used += 1;
      gh.need = needFor(gh.used);
      gh.active = true;
      gh.left = ghcfg.durationSec;
      gh.grace = 0;
      gh.burst = 1;
      if (g.hooks.ghost) g.hooks.ghost('start');
      return true;
    },
    setPlayerCar(car) {
      P.w = car.w;
      P.l = car.l;
      player.laneChangeSec = car.laneChangeSec;
    },
    update,
  };
  player.onSteer = (dir, moved) => { if (g.mode === 'run' && g.hooks.steer) g.hooks.steer(dir, moved); };

  function resetWorld(seed: number, keepRoad: boolean) {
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

  function addGhostEnergy() {
    const gh = g.ghost;
    gh.energy += 1;
    let evt: GhostEvent = 'energy';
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

  function insideAnyCar(): boolean {
    const cars = traffic.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (Math.abs(c.lat - player.lat) < (c.w * HIT_W + P.w * HIT_W) / 2 && Math.abs(c.z - g.dist) < (c.len * HIT_L + P.l * HIT_L) / 2) return true;
    }
    return false;
  }

  function updateGhost(dt: number) {
    const gh = g.ghost;
    if (gh.relock > 0) gh.relock = Math.max(0, gh.relock - dt);
    if (!gh.active) return;
    gh.left -= dt;
    if (gh.left > 0) return;
    gh.left = 0;
    if (insideAnyCar() && gh.grace < ghcfg.maxGraceSec) {
      gh.grace += dt;
      return;
    }
    gh.active = false;
    gh.relock = ghcfg.relockSec;
    gh.endBurst = 1;
    if (g.hooks.ghost) g.hooks.ghost('end');
  }

  function update(dt: number, lanes: LaneSource | null) {
    g.time += dt;
    g.prevDist = g.dist;
    if (g.flash > 0) g.flash = Math.max(0, g.flash - dt * 3.2);
    if (g.shake > 0) g.shake = Math.max(0, g.shake - dt * 2.4);
    {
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
        if (g.hooks.over && g.result) g.hooks.over(g.result);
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
    updateGhost(dt);
    checkTraffic(dt);
  }

  const SUB = 4; // sub-samples per step for the closest approach
  function boxGap(gx: number, gz: number) {
    if (gx > 0 && gz > 0) return Math.hypot(gx, gz);
    return Math.max(gx, gz); // ≤ 0 means touching/overlapping
  }

  function checkTraffic(dt: number) {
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

      if (gx < 0 && gz < 0) {
        if (g.ghost.active) {
          c.ghosted = true;
        } else {
          enc.done = true;
          g.encounters.collision++;
          g.lastEncounter = { verdict: 'collision', margin: 0, gap: 0 };
          crash(c);
          return;
        }
      }
      if (g.ghost.active && !ghcfg.nearMissDuringGhost && gz < 2 + Math.max(0, rel) * 0.35) c.ghosted = true;

      if (!enc.done) {
        for (let k = 1; k <= SUB; k++) {
          const f = k / SUB;
          const gg = boxGap(gxPrev + (gx - gxPrev) * f, Math.abs(dPrev + (d - dPrev) * f) - Lh);
          if (gg < enc.gap) enc.gap = gg;
        }
        const latIn = gx <= 0;
        if (latIn !== enc.latIn) {
          const tc = t0 + dt * (gxPrev / (gxPrev - gx || 1e-9));
          if (latIn) {
            enc.latEnter = tc;
            if (enc.zEnd >= 0 && !enc.zIn) enc.margin = Math.min(enc.margin, tc - enc.zEnd);
          } else enc.latExit = tc;
          enc.latIn = latIn;
        }
        const zIn = gz <= 0;
        if (zIn !== enc.zIn) {
          const tc = t0 + dt * (gzPrev / (gzPrev - gz || 1e-9));
          if (zIn) {
            enc.zStart = tc;
            if (enc.latExit >= 0 && !enc.latIn) enc.margin = Math.min(enc.margin, tc - enc.latExit);
          } else enc.zEnd = tc;
          enc.zIn = zIn;
        }
      }

      if (!c.whooshed && rel > 2 && d - c.len / 2 < rel * 0.22 + pl / 2) {
        c.whooshed = true;
        if (g.hooks.pass) g.hooks.pass(c.lat - player.lat, rel);
      }

      if (!enc.done && enc.zEnd >= 0 && !enc.zIn && t1 - enc.zEnd > NM.maxMarginSec) {
        enc.done = true;
        c.passed = true;
        const genuine = enc.margin <= NM.maxMarginSec && enc.gap > 0 && enc.gap <= NM.maxGapM;
        const verdict: Verdict['verdict'] = c.ghosted ? 'ghosted' : genuine ? 'near'
          : enc.margin <= 0.5 || enc.gap <= NM.maxGapM ? 'close' : 'pass';
        g.lastEncounter = { verdict, margin: +enc.margin.toFixed(3), gap: +enc.gap.toFixed(3), type: c.type };
        if (verdict !== 'ghosted') g.encounters[verdict]++;
        if (verdict === 'near') {
          const pts = scoring.nearMiss();
          g.nearFlash = 1;
          g.nearSide = c.lat < player.lat ? -1 : 1;
          g.cam.vx -= g.nearSide * (g.reduceMotion ? 0 : 30);
          if (g.hooks.nearMiss) g.hooks.nearMiss(pts, scoring.combo, c.lat, g.lastEncounter);
          addGhostEnergy();
        }
      }
    }
  }

  function crash(car: Car) {
    g.mode = 'crash';
    g.crashT = 0;
    g.flash = 1;
    g.shake = 1;
    {
      const k = (g.reduceMotion ? 0.35 : 1) * CONFIG.crash.shakePx;
      const side = car.lat < player.lat ? 1 : car.lat > player.lat ? -1 : 0;
      g.cam.vx = side * k * 38;
      g.cam.vy = k * 30;
    }
    g.crashCar = car;
    player.tilt = (car.lat < player.lat ? 1 : -1) * 0.22;
    g.result = {
      score: scoring.score,
      distance: Math.floor(g.dist - g.runStartDist),
      nearMisses: scoring.nearMisses,
      bestCombo: scoring.bestCombo,
      time: g.runTime,
      ghostsUsed: g.ghost.used,
      ghostsEarned: g.ghost.earned,
      runId: g.runStamp,
    };
    if (g.hooks.crash) g.hooks.crash(g.result);
  }

  return g;
}
