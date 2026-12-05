// LongDrive — what a genuine run can look like (server-side checks).
//
// The game's rules make a run's numbers depend on each other:
//   • speed depends ONLY on time into the run: v(t) = s + (m − s)(1 − e^(−t/r))
//     (js/game/game.js speedAt), so a run of T seconds covers a known distance
//   • score = metres driven + near-miss bonuses, each 50 × (combo + 1) with
//     combo 1…20 (js/game/scoring.js), so score − distance must be a sum of
//     legal bonuses for the reported near misses and best combo
//   • a run id starts with the time the run began (base-36 ms, game.js runStamp)
// A submission that breaks any of these was not produced by the game as it
// is. This cannot stop someone who rebuilds consistent numbers by hand: the
// browser is not trusted hardware, and nothing here claims to be cheat-proof.
//
// The constants MUST match js/config.js — tests/backend_test.mjs checks it.

export const RULES = Object.freeze({
  startSpeed: 30,        // CONFIG.player.startSpeed (m/s)
  maxSpeed: 58,          // CONFIG.player.maxSpeed
  rampSec: 95,           // CONFIG.player.rampSec
  pointsPerMetre: 1,     // CONFIG.scoring.pointsPerMetre
  nearMissBase: 50,      // CONFIG.scoring.nearMissBase
  maxCombo: 20,          // CONFIG.scoring.maxCombo
  carIds: Object.freeze(['coupe', 'veloce', 'furia', 'atlas', 'kestrel']), // CONFIG GARAGE.cars ids
  maxRunSec: 3 * 3600,   // longer than any plausible run
  minNearMissGapSec: 0.2, // traffic spawns ≥ 0.40 s apart, at most 2 side by side
  maxAgeMs: 30 * 24 * 3600 * 1000, // offline runs can be sent up to 30 days later
  maxClockAheadMs: 10 * 60 * 1000, // phone clock may run a little fast
  distanceTolerance: 0.01, // 1 % + 5 m (fixed 60 Hz steps, rounding)
  distanceSlackM: 5,
});

/** Metres covered after T seconds of a run (exact integral of speedAt). */
export function distanceAt(T, R = RULES) {
  const s = R.startSpeed, m = R.maxSpeed, r = R.rampSec;
  return s * T + (m - s) * (T - r * (1 - Math.exp(-T / r)));
}

/** Start time encoded in the game's run id ("<base36 ms>-<random>"), or NaN. */
export function runStartMs(runId) {
  const m = /^([0-9a-z]{6,12})-[0-9a-z]{1,12}$/.exec(String(runId || ''));
  return m ? parseInt(m[1], 36) : NaN;
}

const int = (v) => Number.isInteger(v) && v >= 0;

/**
 * check(run, now) → { ok: true, run: {...clean} } | { ok: false, code, message }
 * run: { id, distance, score, timeSec, endedAt, nearMisses, bestCombo, car, careerRuns? }
 */
export function checkRun(run, now = Date.now(), R = RULES) {
  const bad = (code, message) => ({ ok: false, code, message });
  if (!run || typeof run !== 'object') return bad('malformed', 'Bad run.');
  const { id, distance, score, timeSec, endedAt, nearMisses, bestCombo, car } = run;
  const startedAt = runStartMs(id);
  if (!Number.isFinite(startedAt)) return bad('malformed', 'Bad run id.');
  if (![distance, score, nearMisses, bestCombo].every(int)) return bad('malformed', 'Bad numbers.');
  if (typeof timeSec !== 'number' || !Number.isFinite(timeSec) || timeSec <= 0 || timeSec > R.maxRunSec) return bad('time', 'Impossible run time.');
  if (!int(endedAt)) return bad('malformed', 'Bad end time.');
  if (typeof car !== 'string' || !R.carIds.includes(car)) return bad('car', 'Unknown car.');
  // when: not in the future, not too old, long enough for the driving time
  if (endedAt > now + R.maxClockAheadMs || startedAt > now + R.maxClockAheadMs) return bad('clock', 'Run is from the future.');
  if (endedAt < now - R.maxAgeMs) return bad('old', 'Run is too old to rank.');
  if (endedAt + 2000 < startedAt + timeSec * 1000) return bad('time', 'Run ended before its driving time was up.');
  // distance must match the driving time
  const expect = distanceAt(timeSec, R);
  if (Math.abs(distance - expect) > expect * R.distanceTolerance + R.distanceSlackM) return bad('distance', 'Distance doesn’t match the run time.');
  // score = metres + legal near-miss bonuses
  const N = nearMisses, C = bestCombo;
  if (N > Math.ceil(timeSec / R.minNearMissGapSec)) return bad('near', 'Too many near misses for the run time.');
  if (N === 0 ? C !== 0 : C < 1 || C > Math.min(N, R.maxCombo)) return bad('combo', 'Combo doesn’t match the near misses.');
  const bonus = score - distance * R.pointsPerMetre;
  const b = R.nearMissBase;
  let min = 0, max = 0;
  for (let i = 1; i <= C; i++) min += b * (i + 1);   // one streak up to the best combo…
  min += b * 2 * (N - C);                             // …every other near miss at least combo 1
  for (let i = 1; i <= N; i++) max += b * (Math.min(i, C) + 1);
  const rem = ((bonus % b) + b) % b;
  if (bonus < min - 1 || bonus > max + 1 || (rem > 1 && rem < b - 1)) return bad('score', 'Score doesn’t match the run.');
  const careerRuns = Number.isInteger(run.careerRuns) && run.careerRuns >= 0 && run.careerRuns <= 1e6 ? run.careerRuns : 0;
  return { ok: true, run: { id: String(id), startedAt, endedAt, timeSec, distance, score, nearMisses: N, bestCombo: C, car, careerRuns } };
}
