// LongDrive — traffic: seeded spawning that gets denser and more often
// paired as the run goes on, same-lane spacing, a fairness check for every
// new car, and despawning behind the player. Port of js/game/traffic.js:
// same order of random draws, so a seed gives the same traffic.
import { VEHICLES } from './config.generated.ts';
import { isFair, type FairCar } from './fairness.ts';
import type { Rng } from './rng.ts';

export type TrafficType = Exclude<keyof typeof VEHICLES, 'player'>;
const TYPES = (Object.keys(VEHICLES) as (keyof typeof VEHICLES)[]).filter((t) => t !== 'player') as TrafficType[];

export interface TrafficCfg {
  spawnAhead: number; despawnBehind: number; intervalEasy: number; intervalHard: number;
  pairEasy: number; pairHard: number; sameLaneGap: number;
  fairLaneChangeSec: number; fairMargin: number; fairStep: number;
}

export interface Encounter {
  latIn: boolean; latExit: number; latEnter: number; zIn: boolean; zStart: number; zEnd: number;
  margin: number; gap: number; done: boolean;
}

export interface Car {
  id: number; type: TrafficType; color: string; lane: number; lat: number; len: number; w: number;
  z: number; prevZ: number; v: number; passed: boolean; ghosted: boolean; whooshed: boolean; enc: Encounter | null;
}

export interface Traffic {
  cars: Car[];
  stats: { spawned: number; rejectedUnfair: number; rejectedSpacing: number };
  reset(r: Rng): void;
  update(dt: number, dist: number, runTime: number, level: number, speedAt: (t: number) => number, playerLen: number, spawning: boolean): void;
  setColors(map: Record<string, readonly string[]>): void;
}

interface Spec { w: number; l: number; speed: readonly number[]; weight: number }
const spec = (t: TrafficType) => VEHICLES[t] as unknown as Spec;

export function createTraffic(tcfg: TrafficCfg, laneWidth: number): Traffic {
  const cars: Car[] = [];
  const pool: Car[] = [];
  let rng: Rng = null as unknown as Rng;
  let timer = 0;
  let nextId = 1;
  const stats = { spawned: 0, rejectedUnfair: 0, rejectedSpacing: 0 };
  let cand: FairCar[] = [{ z: 0, v: 0, lane: 0, len: 0 }, { z: 0, v: 0, lane: 0, len: 0 }];
  const laneOrder = [0, 1, 2];
  let colorLookup: Record<string, readonly string[]> = {};

  function pickType(): TrafficType {
    let u = rng.next();
    let total = 0;
    for (const t of TYPES) total += spec(t).weight;
    u *= total;
    for (const t of TYPES) {
      u -= spec(t).weight;
      if (u <= 0) return t;
    }
    return 'sedan';
  }

  function reset(r: Rng) {
    rng = r;
    while (cars.length) pool.push(cars.pop()!);
    timer = 1.2; // a short clear stretch at the start of every run
    stats.spawned = stats.rejectedUnfair = stats.rejectedSpacing = 0;
  }

  function placeable(c: FairCar, dist: number, vp: number): boolean {
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (o.lane !== c.lane) continue;
      const gap = Math.abs(o.z - c.z) - (o.len + c.len) / 2;
      if (gap < tcfg.sameLaneGap) return false;
      if (o.z < c.z && o.v > c.v) {
        const tCatch = (gap - 2) / (o.v - c.v);
        const tPass = (o.z - dist + 12) / Math.max(1, vp - o.v);
        if (tCatch < tPass) c.v = o.v;
      }
    }
    return true;
  }

  function trySpawn(dist: number, runTime: number, level: number, speedAt: (t: number) => number, playerLen: number): number {
    const vp = speedAt(runTime);
    const pair = rng.next() < tcfg.pairEasy + (tcfg.pairHard - tcfg.pairEasy) * level;
    for (let i = 2; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = laneOrder[i]; laneOrder[i] = laneOrder[j]; laneOrder[j] = t;
    }
    let placed = 0;
    const wanted = pair ? 2 : 1;
    const accepted: ({ type: TrafficType; sp: Spec; lane: number; z: number; v: number } | null)[] = [null, null];
    for (let li = 0; li < 3 && placed < wanted; li++) {
      const type = pickType();
      const sp = spec(type);
      const c = cand[placed];
      c.lane = laneOrder[li];
      c.len = sp.l;
      c.z = dist + tcfg.spawnAhead + sp.l / 2 + (placed ? rng.range(-3, 3) : 0);
      c.v = rng.range(sp.speed[0], sp.speed[1]);
      if (!placeable(c, dist, vp)) { stats.rejectedSpacing++; continue; }
      const fair = isFair(cars, placed ? cand[0] : c, placed ? c : null, dist, speedAt, runTime, playerLen, tcfg);
      if (!fair) { stats.rejectedUnfair++; continue; }
      accepted[placed] = { type, sp, lane: c.lane, z: c.z, v: c.v };
      cand[placed] = { z: c.z, v: c.v, lane: c.lane, len: c.len };
      placed++;
    }
    for (let i = 0; i < placed; i++) {
      const a = accepted[i]!;
      const car = pool.pop() || ({} as Car);
      car.id = nextId++;
      car.type = a.type;
      car.color = rng.pick(colorLookup[a.type]);
      if (car.color === 'green' && rng.next() < 0.65) car.color = rng.pick(colorLookup[a.type]); // green stays rare
      car.lane = a.lane;
      car.lat = (a.lane - 1) * laneWidth;
      car.len = a.sp.l;
      car.w = a.sp.w;
      car.z = car.prevZ = a.z;
      car.v = a.v;
      car.passed = false;
      car.ghosted = false;
      car.whooshed = false;
      car.enc = null;
      cars.push(car);
      stats.spawned++;
    }
    cand = [{ z: 0, v: 0, lane: 0, len: 0 }, { z: 0, v: 0, lane: 0, len: 0 }];
    return placed;
  }

  function update(dt: number, dist: number, runTime: number, level: number, speedAt: (t: number) => number, playerLen: number, spawning: boolean) {
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.prevZ = c.z;
      c.z += c.v * dt;
    }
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

  return { cars, stats, reset, update, setColors(map) { colorLookup = map; } };
}
