// LongDrive — traffic.
//
// Cars drive the same way as the player, but slower, so they come
// towards the camera. Each car keeps a constant speed and its lane, which
// makes traffic readable and lets the fairness check predict exactly
// when each lane will be blocked. Difficulty rises through spawn rate,
// side-by-side pairs and the player's own increasing speed.

import { VEHICLES } from '../config.js';
import { isFair } from './fairness.js';

const TYPES = Object.keys(VEHICLES).filter((t) => t !== 'player');

export function createTraffic(tcfg, laneWidth) {
  const cars = [];
  const pool = [];
  let rng = null;
  let timer = 0;
  let nextId = 1;
  const stats = { spawned: 0, rejectedUnfair: 0, rejectedSpacing: 0 };
  const cand = [{ z: 0, v: 0, lane: 0, len: 0 }, { z: 0, v: 0, lane: 0, len: 0 }];
  const laneOrder = [0, 1, 2];

  function pickType() {
    let u = rng.next();
    let total = 0;
    for (const t of TYPES) total += VEHICLES[t].weight;
    u *= total;
    for (const t of TYPES) {
      u -= VEHICLES[t].weight;
      if (u <= 0) return t;
    }
    return 'sedan';
  }

  function reset(r) {
    rng = r;
    while (cars.length) pool.push(cars.pop());
    timer = 1.2; // a short clear stretch at the start of every run
    stats.spawned = stats.rejectedUnfair = stats.rejectedSpacing = 0;
  }

  // Lane spacing + no catching up with a slower car ahead in the same lane.
  function placeable(c, dist, vp) {
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (o.lane !== c.lane) continue;
      const gap = Math.abs(o.z - c.z) - (o.len + c.len) / 2;
      if (gap < tcfg.sameLaneGap) return false;
      if (o.z < c.z && o.v > c.v) {
        // o is behind the new car (nearer the player) and faster: would it catch up
        // before it passes the player? If so, match speeds.
        const tCatch = (gap - 2) / (o.v - c.v);
        const tPass = (o.z - dist + 12) / Math.max(1, vp - o.v);
        if (tCatch < tPass) c.v = o.v;
      }
    }
    return true;
  }

  function trySpawn(dist, runTime, level, speedAt, playerLen) {
    const vp = speedAt(runTime);
    const pair = rng.next() < tcfg.pairEasy + (tcfg.pairHard - tcfg.pairEasy) * level;
    // shuffle lane order
    for (let i = 2; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = laneOrder[i]; laneOrder[i] = laneOrder[j]; laneOrder[j] = t;
    }
    let placed = 0;
    const wanted = pair ? 2 : 1;
    const accepted = [null, null];
    for (let li = 0; li < 3 && placed < wanted; li++) {
      const type = pickType();
      const spec = VEHICLES[type];
      const c = cand[placed];
      c.lane = laneOrder[li];
      c.len = spec.l;
      c.z = dist + tcfg.spawnAhead + spec.l / 2 + (placed ? rng.range(-3, 3) : 0);
      c.v = rng.range(spec.speed[0], spec.speed[1]);
      if (!placeable(c, dist, vp)) { stats.rejectedSpacing++; continue; }
      const fair = isFair(cars, placed ? cand[0] : c, placed ? c : null, dist, speedAt, runTime, playerLen, tcfg);
      if (!fair) { stats.rejectedUnfair++; continue; }
      accepted[placed] = { type, spec, lane: c.lane, z: c.z, v: c.v };
      // keep the accepted candidate object stable for the pair check
      cand[placed] = { z: c.z, v: c.v, lane: c.lane, len: c.len };
      placed++;
    }
    for (let i = 0; i < placed; i++) {
      const a = accepted[i];
      const car = pool.pop() || {};
      car.id = nextId++;
      car.type = a.type;
      car.color = rng.pick(colorsFor(a.type));
      if (car.color === 'green' && rng.next() < 0.65) car.color = rng.pick(colorsFor(a.type)); // green stays rare
      car.lane = a.lane;
      car.lat = (a.lane - 1) * laneWidth;
      car.len = a.spec.l;
      car.w = a.spec.w;
      car.z = car.prevZ = a.z;
      car.v = a.v;
      car.passed = false;   // judged (near miss or not) — once per encounter
      car.ghosted = false;
      car.whooshed = false; // pass-by sound cue (cars are pooled: reset every spawn)
      car.enc = null;       // near-miss encounter tracking (game.js)
      cars.push(car);
      stats.spawned++;
    }
    cand[0] = { z: 0, v: 0, lane: 0, len: 0 };
    cand[1] = { z: 0, v: 0, lane: 0, len: 0 };
    return placed;
  }

  let colorLookup = null;
  function colorsFor(type) {
    return colorLookup[type];
  }

  function update(dt, dist, runTime, level, speedAt, playerLen, spawning) {
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.prevZ = c.z;
      c.z += c.v * dt;
    }
    // remove cars well behind the player
    for (let i = cars.length - 1; i >= 0; i--) {
      if (cars[i].z - dist < -tcfg.despawnBehind) pool.push(cars.splice(i, 1)[0]);
    }
    if (!spawning) return;
    timer -= dt;
    if (timer <= 0) {
      const placed = trySpawn(dist, runTime, level, speedAt, playerLen);
      const base = tcfg.intervalEasy + (tcfg.intervalHard - tcfg.intervalEasy) * level;
      timer = placed ? base * rng.range(0.75, 1.25) : 0.15; // retry soon if blocked
    }
  }

  return {
    cars,
    stats,
    reset,
    update,
    setColors(map) { colorLookup = map; },
  };
}
