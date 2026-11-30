// LongDrive — fairness check: "is there always a way through?"
//
// Before any new car is added, we look ahead in time at the player's
// position. Every car (constant speed) blocks its lane for a known time
// window as it passes the player. We then check, step by step, that at
// least one lane is reachable and free at every moment — where moving
// to a neighbouring lane takes a full lane change plus a human reaction
// margin, and both lanes must be clear while it happens.
// If the new car would ever leave zero reachable lanes, it is not added.

const MAX_STEPS = 420;
const LANES = 3;
const blocked = [new Uint8Array(MAX_STEPS + 1), new Uint8Array(MAX_STEPS + 1), new Uint8Array(MAX_STEPS + 1)];
const prefix = [new Uint16Array(MAX_STEPS + 2), new Uint16Array(MAX_STEPS + 2), new Uint16Array(MAX_STEPS + 2)];
const reach = new Uint8Array(MAX_STEPS + 1);
const S = new Float64Array(MAX_STEPS + 1);

function freeRange(lane, a, b) {
  // lane free for every step in [a, b]
  if (a < 0) a = 0;
  return prefix[lane][b + 1] - prefix[lane][a] === 0;
}

/**
 * @param cars        array of { z, v, lane, len } (lane 0..2)
 * @param extraA/B    optional candidate cars (same shape) or null
 * @param playerDist  player's world distance now
 * @param speedAt     function(runTimeSeconds) → player speed
 * @param runTime     current run time
 * @param playerLen   player length in metres
 * @param cfg         CONFIG.traffic
 */
export function isFair(cars, extraA, extraB, playerDist, speedAt, runTime, playerLen, cfg) {
  const h = cfg.fairStep;
  const vp0 = speedAt(runTime);

  // Horizon: until the last car has passed the player.
  let horizon = 0;
  const consider = (c) => {
    const rel = Math.max(1, vp0 - c.v);
    const t = (c.z - playerDist + c.len + playerLen) / rel;
    if (t > horizon) horizon = t;
  };
  for (let i = 0; i < cars.length; i++) consider(cars[i]);
  if (extraA) consider(extraA);
  if (extraB) consider(extraB);
  let N = Math.min(MAX_STEPS, Math.ceil(horizon / h) + 2);
  if (N < 2) return true;

  // Player position over time (speed slowly rises with difficulty).
  S[0] = playerDist;
  for (let n = 1; n <= N; n++) S[n] = S[n - 1] + speedAt(runTime + n * h) * h;

  for (let l = 0; l < LANES; l++) blocked[l].fill(0, 0, N + 1);
  const mark = (c) => {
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
      // Stay in lane
      if ((reach[n - 1] >> l) & 1 && !blocked[l][n]) next |= 1 << l;
    }
    if (n >= k) {
      const from = reach[n - k];
      for (let l = 0; l < LANES; l++) {
        if (!((from >> l) & 1)) continue;
        for (let dl = -1; dl <= 1; dl += 2) {
          const t = l + dl;
          if (t < 0 || t >= LANES) continue;
          // destination clear for the whole change, origin clear for its first half
          if (freeRange(t, n - k, n) && freeRange(l, n - k, n - k + half)) next |= 1 << t;
        }
      }
    }
    reach[n] = next;
    if (!next) return false;
  }
  return true;
}
