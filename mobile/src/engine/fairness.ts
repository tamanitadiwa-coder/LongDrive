// LongDrive — traffic fairness. Before a car is added, the next few
// seconds are simulated on a 1/30 s grid: the player must always keep a
// reachable free lane (a lane change takes fairLaneChangeSec). Port of
// js/game/fairness.js — same grid, same reachability rules.
export interface FairCar { z: number; v: number; lane: number; len: number }
export interface FairCfg { fairStep: number; fairMargin: number; fairLaneChangeSec: number }

const MAX_STEPS = 420;
const LANES = 3;
const blocked = [new Uint8Array(MAX_STEPS + 1), new Uint8Array(MAX_STEPS + 1), new Uint8Array(MAX_STEPS + 1)];
const prefix = [new Uint16Array(MAX_STEPS + 2), new Uint16Array(MAX_STEPS + 2), new Uint16Array(MAX_STEPS + 2)];
const reach = new Uint8Array(MAX_STEPS + 1);
const S = new Float64Array(MAX_STEPS + 1);

function freeRange(lane: number, a: number, b: number): boolean {
  if (a < 0) a = 0;
  return prefix[lane][b + 1] - prefix[lane][a] === 0;
}

export function isFair(
  cars: readonly FairCar[], extraA: FairCar | null, extraB: FairCar | null,
  playerDist: number, speedAt: (t: number) => number, runTime: number, playerLen: number, cfg: FairCfg,
): boolean {
  const h = cfg.fairStep;
  const vp0 = speedAt(runTime);
  let horizon = 0;
  const consider = (c: FairCar) => {
    const rel = Math.max(1, vp0 - c.v);
    const t = (c.z - playerDist + c.len + playerLen) / rel;
    if (t > horizon) horizon = t;
  };
  for (let i = 0; i < cars.length; i++) consider(cars[i]);
  if (extraA) consider(extraA);
  if (extraB) consider(extraB);
  const N = Math.min(MAX_STEPS, Math.ceil(horizon / h) + 2);
  if (N < 2) return true;

  S[0] = playerDist;
  for (let n = 1; n <= N; n++) S[n] = S[n - 1] + speedAt(runTime + n * h) * h;

  for (let l = 0; l < LANES; l++) blocked[l].fill(0, 0, N + 1);
  const mark = (c: FairCar) => {
    const reachD = (c.len + playerLen) / 2 + cfg.fairMargin;
    const b = blocked[c.lane];
    for (let n = 0; n <= N; n++) {
      const d = c.z + c.v * n * h - S[n];
      if (d < reachD && d > -reachD) b[n] = 1;
    }
  };
  for (let i = 0; i < cars.length; i++) mark(cars[i]);
  if (extraA) mark(extraA);
  if (extraB) mark(extraB);

  for (let l = 0; l < LANES; l++) {
    const p = prefix[l];
    const b = blocked[l];
    p[0] = 0;
    for (let n = 0; n <= N; n++) p[n + 1] = p[n] + b[n];
  }

  const k = Math.max(1, Math.round(cfg.fairLaneChangeSec / h));
  const half = Math.max(1, k >> 1);

  let r = 0;
  for (let l = 0; l < LANES; l++) if (!blocked[l][0]) r |= 1 << l;
  reach[0] = r;
  if (!r) return false;

  for (let n = 1; n <= N; n++) {
    let next = 0;
    for (let l = 0; l < LANES; l++) {
      if ((reach[n - 1] >> l) & 1 && !blocked[l][n]) next |= 1 << l;
    }
    if (n >= k) {
      const from = reach[n - k];
      for (let l = 0; l < LANES; l++) {
        if (!((from >> l) & 1)) continue;
        for (let dl = -1; dl <= 1; dl += 2) {
          const t = l + dl;
          if (t < 0 || t >= LANES) continue;
          if (freeRange(t, n - k, n) && freeRange(l, n - k, n - k + half)) next |= 1 << t;
        }
      }
    }
    reach[n] = next;
    if (!next) return false;
  }
  return true;
}
