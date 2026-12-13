// LongDrive — mobile engine parity. Runs the mobile app's TypeScript engine
// (mobile/src/engine/*.ts, via Node's built-in type stripping) side by side
// with the browser game's original JavaScript and requires identical
// results. Run: node --no-warnings tests/mobile_engine_test.mjs
import { CONFIG } from '../js/config.js';
import * as webRng from '../js/game/rng.js';
import { createView as webView } from '../js/game/view.js';
import { createPlayer as webPlayer } from '../js/game/player.js';
import * as mRng from '../mobile/src/engine/rng.ts';
import { createView as mView } from '../mobile/src/engine/view.ts';
import { createPlayer as mPlayer } from '../mobile/src/engine/player.ts';
import { createStepClock } from '../mobile/src/engine/loop.ts';
import { CONFIG as MCONFIG, GARAGE as MGARAGE } from '../mobile/src/engine/config.generated.ts';
import { GARAGE, VEHICLES } from '../js/config.js';
import { createGame as webGame } from '../js/game/game.js';
import { createGame as mGame, trafficColors } from '../mobile/src/engine/game.ts';
import { checkRun } from '../backend/handles/src/run-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, info = '') => { if (cond) { pass++; console.log('ok  ', name); } else { fail++; console.log('FAIL', name, info); } };

// configuration is generated from js/config.js
ok('config: CONFIG identical to js/config.js', JSON.stringify(MCONFIG) === JSON.stringify(CONFIG));
ok('config: GARAGE identical to js/config.js', JSON.stringify(MGARAGE) === JSON.stringify(GARAGE));

// seeded random numbers
{
  let same = true;
  for (const seed of [1, 7, 42, 123456789, 0xdeadbeef, 2 ** 31 + 5]) {
    const a = webRng.createRng(seed), b = mRng.createRng(seed);
    for (let i = 0; i < 2000; i++) {
      if (a.next() !== b.next()) same = false;
      if (a.range(3, 9) !== b.range(3, 9)) same = false;
      if (a.int(0, 5) !== b.int(0, 5)) same = false;
      if (a.chance(0.3) !== b.chance(0.3)) same = false;
    }
    if (a.seed !== b.seed) same = false;
  }
  ok('rng: mulberry32 sequences identical (6 seeds × 8000 draws)', same);
  let h = true;
  for (let n = -5000; n < 5000; n += 7) for (const s of [0, 11, 23, 37, 41, 53, 59, 71]) if (webRng.hash01(n, s) !== mRng.hash01(n, s)) h = false;
  ok('rng: hash01 identical (road decoration hash)', h);
}

// camera projection
{
  const a = webView(CONFIG.view), b = mView(MCONFIG.view);
  let same = true;
  for (const [W, H] of [[390, 844], [393, 852], [360, 800], [412, 915]]) {
    a.resize(W, H); b.resize(W, H);
    for (const k of ['pxPerM', 'Yp', 'Yh', 'dTop', 'dBottom', 'roadHalf']) if (a[k] !== b[k]) same = false;
    for (let d = -10; d < 120; d += 3.3) for (let lat = -7; lat <= 7; lat += 1.75) {
      if (a.x(lat, d) !== b.x(lat, d) || a.y(d) !== b.y(d) || a.p(d) !== b.p(d)) same = false;
    }
    for (let y = 0; y <= H; y += 17) if (a.dAt(y) !== b.dAt(y)) same = false;
  }
  ok('view: projection identical on 4 phone sizes', same);
}

// player lane changes, buffer acceptance, edge bump and tilt
{
  const script = new Map([[3, 'left'], [5, 'left'], [6, 'left'], [40, 'right'], [41, 'right'], [42, 'right'], [43, 'right'], [90, 'left'], [130, 'right'], [131, 'left']]);
  const run = (make) => {
    const p = make({ laneChangeSec: 0.165, acceptNextAt: CONFIG.player.acceptNextAt }, CONFIG.view.laneWidth);
    const q = [];
    const lanes = { take: () => q.shift() || null };
    const trace = [];
    for (let i = 0; i < 200; i++) {
      if (script.has(i)) q.push({ dir: script.get(i), recv: 0 });
      p.update(1 / 60, lanes);
      trace.push([p.lane, p.lat, p.tilt, p.bump, p.t]);
    }
    return trace;
  };
  ok('player: 200-step steering trace identical', JSON.stringify(run(webPlayer)) === JSON.stringify(run(mPlayer)));
}

// speed curve and distance (game.js: speedAt, metres = speed × dt)
{
  const webSpeedAt = (t) => CONFIG.player.startSpeed + (CONFIG.player.maxSpeed - CONFIG.player.startSpeed) * (1 - Math.exp(-t / CONFIG.player.rampSec));
  const g = mGame();
  let same = true;
  for (let t = 0; t < 600; t += 0.37) if (webSpeedAt(t) !== g.speedAt(t)) same = false;
  ok('speed: curve identical (108 → 209 km/h)', same);
  g.view.resize(393, 852);
  g.trafficEnabled = false;
  g.attract(7);
  g.startRun(1, 'x');
  for (let i = 0; i < 3600; i++) g.update(1 / 60, null);
  const exact = 30 * 60 + 28 * (60 - 95 * (1 - Math.exp(-60 / 95)));
  ok('drive: 60 s distance matches the exact integral within 0.5 m', Math.abs(g.dist - g.runStartDist - exact) < 0.5, `${g.dist - g.runStartDist} vs ${exact}`);
}

// fixed-step clock rules (js/core/loop.js)
{
  const c = createStepClock(60, 0.25, 8);
  let steps = 0;
  c.frame(0, () => steps++);
  c.frame(1000 / 60, () => steps++);
  ok('clock: one display frame at 60 Hz = one step', steps === 1, String(steps));
  steps = 0;
  c.frame(1000 / 60 + 5000, () => steps++);
  ok('clock: a 5 s stall is capped (≤ 8 steps, backlog dropped)', steps === 8, String(steps));
}

// the five garage cars and the traffic categories never share artwork
{
  const garageSprites = MGARAGE.cars.map((c) => c.sprite);
  const trafficTypes = Object.keys(VEHICLES).filter((t) => t !== 'player');
  const playerSprites = ['player', 'veloce', 'furia', 'atlas', 'kestrel'];
  ok('garage: exactly five player cars (Arrow, Veloce, Furia, Atlas, Kestrel GT)', MGARAGE.cars.length === 5 && JSON.stringify(garageSprites) === JSON.stringify(playerSprites), garageSprites.join());
  ok('traffic: six categories (hatchback, sedan, coupé, SUV, van, truck), none of them a garage sprite',
    JSON.stringify(trafficTypes.sort()) === JSON.stringify(['coupe', 'hatch', 'sedan', 'suv', 'truck', 'van']) && !trafficTypes.some((t) => garageSprites.includes(t)), trafficTypes.join());
  const g = mGame(); g.view.resize(393, 852); g.attract(7); g.startRun(99, 'sep');
  const seen = new Set();
  for (let i = 0; i < 60 * 90 && g.mode === 'run'; i++) { g.update(1 / 60, null); for (const c of g.traffic.cars) seen.add(c.type); }
  ok('traffic: 90 s of spawning never produces a garage car', seen.size > 0 && [...seen].every((t) => trafficTypes.includes(t)), [...seen].join());
}

// whole game: seeded runs with a dodging bot, through both engines
{
  globalThis.performance ??= { now: () => Date.now() };
  const colors = trafficColors();
  const fake = { vehicles: {} };
  for (const t of Object.keys(VEHICLES)) fake.vehicles[t] = { colors: colors[t] };
  const snap = (g) => JSON.stringify([
    g.mode, g.dist, g.speed, g.runTime, g.player.lat, g.player.lane, g.player.tilt,
    g.scoring.score, g.scoring.combo, g.scoring.nearMisses, g.scoring.bestCombo,
    g.ghost.charges, g.ghost.energy, g.ghost.need, g.ghost.active, g.ghost.left, g.ghost.used, g.ghost.earned,
    g.cam.x, g.cam.vx, g.nearFlash, g.flash,
    g.traffic.cars.map((c) => [c.id, c.type, c.color, c.lane, c.z, c.v, c.passed, c.ghosted]),
    g.env.objectCount ?? g.env.objects.length,
  ]);
  // A late-dodging driver (late dodges are what make near misses):
  // time to reach the next car in each lane; switch when this lane is about to close.
  const bot = (g) => {
    const p = g.player;
    if (p.t < 1) return null;
    const clear = (lane) => {
      let t = Infinity;
      for (const c of g.traffic.cars) {
        if (c.lane !== lane) continue;
        const d = c.z - g.dist, reachD = (c.len + g.P.l) / 2 + 0.3;
        if (Math.abs(d) < reachD) return -1;
        if (d > 0) t = Math.min(t, (d - reachD) / Math.max(0.1, g.speed - c.v));
      }
      return t;
    };
    const c = [clear(0), clear(1), clear(2)];
    const here = c[p.lane];
    let best = p.lane;
    for (let k = 0; k < 3; k++) if (c[k] > c[best] + 0.05) best = k;
    if (best === p.lane) return null;
    const dir = best < p.lane ? -1 : 1;
    if (c[p.lane + dir] === -1) return null;                   // something alongside: wait
    const far = Math.abs(best - p.lane) === 2;
    if (here > (far ? 0.9 : 0.16)) return null;                // dodge late (near misses), plan far moves early
    return dir < 0 ? 'left' : 'right';
  };
  let seedsSame = 0, seeds = 0, nearTotal = 0, ghostUses = 0, crashes = 0, firstDiff = '', resultsOk = 0;
  for (let s = 0; s < 24; s++) {
    const a = webGame(fake), b = mGame();
    a.view.resize(393, 852); b.view.resize(393, 852);
    a.setGhostCapacity(1 + (s % 3)); b.setGhostCapacity(1 + (s % 3));
    a.attract(7); b.attract(7);
    let same = true;
    for (let i = 0; i < 90 && same; i++) { a.update(1 / 60, null); b.update(1 / 60, null); if (snap(a) !== snap(b)) { same = false; firstDiff ||= `seed ${s} attract step ${i}`; } }
    const stamp = (Date.now() - 400000).toString(36) + '-test' + s;
    a.startRun(5000 + s * 7919); a.runStamp = stamp; b.startRun(5000 + s * 7919, stamp);
    const qa = [], qb = [];
    const la = { take: () => qa.shift() || null }, lb = { take: () => qb.shift() || null };
    for (let i = 0; i < 60 * 300 && same && a.mode !== 'over'; i++) {
      const dir = a.mode === 'run' ? bot(a) : null;
      if (dir) { qa.push({ dir, recv: 0 }); qb.push({ dir, recv: 0 }); }
      if (a.mode === 'run' && a.ghost.charges > 0 && i % 97 === 0) { a.activateGhost(); b.activateGhost(); }
      a.update(1 / 60, la); b.update(1 / 60, lb);
      if (snap(a) !== snap(b)) { same = false; firstDiff ||= `seed ${s} run step ${i}`; }
    }
    seeds++;
    if (same) seedsSame++;
    nearTotal += a.scoring.nearMisses; ghostUses += a.ghost.used;
    if (a.result) {
      crashes++;
      if (JSON.stringify(a.result) === JSON.stringify(b.result)) {
        const r = b.result;
        const chk = checkRun({ id: r.runId, distance: r.distance, score: r.score, timeSec: r.time, nearMisses: r.nearMisses, bestCombo: r.bestCombo, endedAt: Date.now(), car: 'coupe', careerRuns: 1 }, Date.now());
        if (chk.ok) resultsOk++; else firstDiff ||= `seed ${s} server refused: ${chk.reason}`;
      }
    }
  }
  ok(`game: ${seeds} seeded runs step-for-step identical to the browser game (traffic, scenery, steering, score, Ghost, crash)`, seedsSame === seeds, firstDiff);
  ok(`game: the runs include real near misses (${nearTotal}) and Ghost uses (${ghostUses})`, nearTotal > 20 && ghostUses > 3, `${nearTotal} near, ${ghostUses} ghost`);
  ok(`game: every crashed run's result is identical and accepted by the server's checkRun (${resultsOk}/${crashes})`, crashes > 0 && resultsOk === crashes, firstDiff);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
