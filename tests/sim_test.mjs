// Headless gameplay verification (Node): fairness, near-miss, collisions, scoring.
import { CONFIG, VEHICLES } from '../js/config.js';
import { createGame } from '../js/game/game.js';
import { capacityFor, nextUnlock } from '../js/game/progression.js';

globalThis.performance ??= { now: () => Date.now() };
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? `  [${detail}]` : '')); };

const fakeAssets = { vehicles: {} };
for (const t of Object.keys(VEHICLES)) fakeAssets.vehicles[t] = { colors: ['white', 'red'] };

function newGame() {
  const g = createGame(fakeAssets);
  g.view.resize(393, 852);
  return g;
}

// ---------- 1. Global fairness: record every car over long runs, then prove a path existed ----------
const tau = CONFIG.player.laneChangeSec + 0.08; // real lane change + small margin
let worstGapRuns = 0, totalCars = 0, totalTime = 0;
for (let run = 0; run < 40; run++) {
  const g = newGame();
  g.startRun(1000 + run);
  const spawned = new Map();
  const dt = 1 / 60;
  const T = 240; // 4 minutes per run, reaching high difficulty
  const timeline = []; // [t, dist]
  for (let n = 0; n < T * 60; n++) {
    // drive without collisions: advance world only
    g.runTime += dt;
    g.speed = g.speedAt(g.runTime);
    g.prevDist = g.dist;
    g.dist += g.speed * dt;
    g.env.update(g.dist);
    g.traffic.update(dt, g.dist, g.runTime, g.levelAt(g.runTime), g.speedAt, VEHICLES.player.l, true);
    for (const c of g.traffic.cars) if (!spawned.has(c.id)) spawned.set(c.id, { z0: c.z, t0: g.runTime, v: c.v, lane: c.lane, len: c.len });
    timeline.push(g.dist);
  }
  totalCars += spawned.size; totalTime += T;
  // occupancy per step at player position (no margin beyond physical size)
  const N = timeline.length;
  const blocked = [new Uint8Array(N), new Uint8Array(N), new Uint8Array(N)];
  for (const c of spawned.values()) {
    const n0 = Math.round(c.t0 / dt);
    for (let n = Math.max(0, n0); n < N; n++) {
      const z = c.z0 + c.v * (n * dt - c.t0);
      const d = z - timeline[n];
      if (Math.abs(d) < (c.len + VEHICLES.player.l) / 2) blocked[c.lane][n] = 1;
      if (d < -20) break;
    }
  }
  const k = Math.round(tau / dt);
  const reach = new Uint8Array(N);
  reach[0] = 0b111;
  let ok = true, failAt = -1;
  const free = (l, a, b) => { for (let i = Math.max(0, a); i <= b; i++) if (blocked[l][i]) return false; return true; };
  for (let n = 1; n < N; n++) {
    let r = 0;
    for (let l = 0; l < 3; l++) if ((reach[n - 1] >> l) & 1 && !blocked[l][n]) r |= 1 << l;
    if (n >= k) for (let l = 0; l < 3; l++) if ((reach[n - k] >> l) & 1) for (const t of [l - 1, l + 1]) {
      if (t < 0 || t > 2) continue;
      if (free(t, n - k, n) && free(l, n - k, n - (k >> 1))) r |= 1 << t;
    }
    reach[n] = r;
    if (!r) { ok = false; failAt = n * dt; break; }
  }
  if (!ok) { worstGapRuns++; console.log('  unfair run', run, 'at', failAt.toFixed(2), 's'); }
}
check('fairness: 40 runs × 4 min, a reachable free lane ALWAYS existed', worstGapRuns === 0, `${totalCars} cars over ${(totalTime / 60).toFixed(0)} min`);
check('traffic density is real (not trivially empty)', totalCars / totalTime > 1.0, `${(totalCars / totalTime).toFixed(2)} cars/sec avg`);

// ---------- 2. Difficulty ramps ----------
{
  const g = newGame();
  const s0 = g.speedAt(0), s60 = g.speedAt(60), s180 = g.speedAt(180);
  check('difficulty: speed rises then levels off', s0 < s60 && s60 < s180 && s180 <= CONFIG.player.maxSpeed, `${s0.toFixed(0)} → ${s60.toFixed(0)} → ${s180.toFixed(0)} m/s`);
  // spawn rate early vs late
  const count = (from, to, seed) => {
    const g2 = newGame(); g2.startRun(seed);
    const ids = new Set();
    for (let n = 0; n < to * 60; n++) {
      g2.runTime += 1 / 60; g2.speed = g2.speedAt(g2.runTime); g2.dist += g2.speed / 60; g2.env.update(g2.dist);
      g2.traffic.update(1 / 60, g2.dist, g2.runTime, g2.levelAt(g2.runTime), g2.speedAt, 4.56, true);
      if (g2.runTime >= from) for (const c of g2.traffic.cars) ids.add(c.id);
    }
    return ids.size;
  };
  const early = count(0, 30, 5), late = count(150, 180, 5);
  check('difficulty: more traffic later in a run', late > early * 1.6, `first 30s: ${early} cars, 150–180s: ${late} cars`);
}

// ---------- 3. Lane changes ----------
{
  const g = newGame(); g.startRun(3);
  const q = []; const lanes = { take: () => q.shift() || null };
  const push = (dir) => q.push({ dir, recv: performance.now() });
  push('left'); for (let i = 0; i < 30; i++) g.update(1 / 60, lanes);
  check('player: swipe left → lane 0 at lat −3.6', g.player.lane === 0 && Math.abs(g.player.lat + 3.6) < 1e-6);
  push('left'); for (let i = 0; i < 30; i++) g.update(1 / 60, lanes);
  check('player: cannot leave the road (stays in lane 0)', g.player.lane === 0 && Math.abs(g.player.lat + 3.6) < 1e-6);
  push('right'); push('right'); for (let i = 0; i < 40; i++) g.update(1 / 60, lanes);
  check('player: two quick swipes → lane 2', g.player.lane === 2 && Math.abs(g.player.lat - 3.6) < 1e-6);
  const g2 = newGame(); g2.startRun(3);
  q.length = 0; push('left');
  let frames = 0; while (g2.player.t < 1 || frames === 0) { g2.update(1 / 60, lanes); frames++; if (frames > 60) break; }
  check('player: one lane change takes ~0.17 s', Math.abs(frames / 60 - CONFIG.player.laneChangeSec) < 0.034, `${(frames / 60).toFixed(3)} s`);
}

// ---------- helper: place a car manually ----------
function placeCar(g, lane, dAhead, v, type = 'sedan') {
  const spec = VEHICLES[type];
  const c = { id: 9999 + Math.random(), type, color: 'white', lane, lat: (lane - 1) * 3.6, len: spec.l, w: spec.w, z: g.dist + dAhead, prevZ: g.dist + dAhead, v, threat: false, close: false, passed: false };
  g.traffic.cars.push(c);
  return c;
}
function quietRun(seed) {
  const g = newGame(); g.startRun(seed);
  g.traffic.update = ((orig) => (dt, dist, rt, lvl, sa, pl, spawning) => orig(dt, dist, rt, lvl, sa, pl, false))(g.traffic.update);
  return g;
}

// ---------- 4. Collision ----------
{
  const g = quietRun(4);
  let crashed = null, over = null;
  g.hooks.crash = (r) => { crashed = r; };
  g.hooks.over = (r) => { over = r; };
  placeCar(g, 1, 40, 15);
  const lanes = { take: () => null };
  for (let i = 0; i < 60 * 4 && !over; i++) g.update(1 / 60, lanes);
  check('collision: car in your lane → crash', !!crashed && g.mode === 'over', `mode ${g.mode}`);
  check('collision: game over after the slow-motion crash', !!over && over.score === crashed.score);
}

// ---------- 5. Near miss (late dodge) + combo ----------
{
  const g = quietRun(6);
  const events = [];
  g.hooks.nearMiss = (pts, combo) => events.push([pts, combo]);
  g.hooks.crash = () => events.push(['CRASH']);
  const q = []; const lanes = { take: () => q.shift() || null };
  // car 1 straight ahead; dodge late (when the gap is about 0.4 s)
  placeCar(g, 1, 30, 14);
  let dodged = false;
  for (let i = 0; i < 60 * 3; i++) {
    const c = g.traffic.cars[0];
    const gap = c ? c.z - g.dist - c.len / 2 - 2.28 : 99;
    if (!dodged && c && gap < (g.speed - c.v) * 0.4) { q.push({ dir: 'left', recv: 0 }); dodged = true; }
    g.update(1 / 60, lanes);
  }
  check('near miss: late dodge rewarded', events.length === 1 && events[0][0] === 100 && events[0][1] === 1, JSON.stringify(events));
  // second near miss within window → combo x2
  placeCar(g, 0, 22, 14);
  dodged = false;
  for (let i = 0; i < 60 * 3; i++) {
    const c = g.traffic.cars.find((x) => !x.passed);
    const gap = c ? c.z - g.dist - c.len / 2 - 2.28 : 99;
    if (!dodged && c && gap < (g.speed - c.v) * 0.4) { q.push({ dir: 'right', recv: 0 }); dodged = true; }
    g.update(1 / 60, lanes);
  }
  check('combo: second near miss inside window → x2, +150', events.length === 2 && events[1][1] === 2 && events[1][0] === 150, JSON.stringify(events));
  check('score: includes distance + bonuses', g.scoring.score === Math.floor(g.scoring.distancePoints) + 250, `${g.scoring.score}`);
  // early, relaxed dodge is NOT a near miss
  const g2 = quietRun(8); const ev2 = [];
  g2.hooks.nearMiss = (p) => ev2.push(p);
  placeCar(g2, 1, 70, 14);
  q.length = 0; q.push({ dir: 'right', recv: 0 });
  for (let i = 0; i < 60 * 5; i++) g2.update(1 / 60, lanes);
  check('near miss: early, relaxed lane change does not count', ev2.length === 0 && g2.mode === 'run');
  // adjacent-lane traffic passing normally is not a near miss
  const g3 = quietRun(9); const ev3 = [];
  g3.hooks.nearMiss = (p) => ev3.push(p);
  placeCar(g3, 0, 40, 14); placeCar(g3, 2, 60, 16);
  for (let i = 0; i < 60 * 5; i++) g3.update(1 / 60, { take: () => null });
  check('near miss: cars simply passing in other lanes do not count', ev3.length === 0 && g3.mode === 'run');
  // combo expires
  const g4 = quietRun(10);
  g4.scoring.nearMiss();
  for (let i = 0; i < 60 * 4; i++) g4.update(1 / 60, { take: () => null });
  check('combo: resets after the window expires', g4.scoring.combo === 0);
}


// ---------- 6. GHOST: earning, storage, activation ----------
{
  const GH = CONFIG.ghost;
  const none = { take: () => null };
  const q = []; const lanes = { take: () => q.shift() || null };
  const quiet = (seed, cap) => {
    const g = newGame(); g.setGhostCapacity(cap); g.startRun(seed);
    g.traffic.update = ((orig) => (dt, dist, rt, lvl, sa, pl) => orig(dt, dist, rt, lvl, sa, pl, false))(g.traffic.update);
    g.events = []; g.hooks.ghost = (e) => g.events.push(e);
    g.nm = 0; g.hooks.nearMiss = () => g.nm++;
    g.crashed = false; g.hooks.crash = () => { g.crashed = true; };
    return g;
  };
  // One genuine near miss: a car straight ahead in the player's lane, dodged late.
  const nearMiss = (g) => {
    const lane = g.player.lane;
    const c = placeCar(g, lane, 30, 14);
    let dodged = false;
    for (let i = 0; i < 60 * 3 && !c.passed; i++) {
      const gap = c.z - g.dist - c.len / 2 - VEHICLES.player.l / 2;
      if (!dodged && gap < (g.speed - c.v) * 0.4) { q.push({ dir: lane > 0 ? 'left' : 'right', recv: 0 }); dodged = true; }
      g.update(1 / 60, lanes);
    }
    for (let i = 0; i < 30; i++) g.update(1 / 60, lanes);
    return c;
  };
  const st = (g) => [g.ghost.charges, g.ghost.energy];

  // Start of run
  for (const cap of [1, 2, 3]) {
    const g = quiet(30 + cap, cap);
    check(`ghost: new run (storage ${cap}) starts with 0 charges and 0/3 energy`, st(g).join() === '0,0' && g.ghost.capacity === cap);
  }
  // The fixed 1/3 → 2/3 → 3/3 cycle
  {
    const g = quiet(40, 1);
    const c1 = nearMiss(g);
    check('ghost: 1st near miss → energy 1/3, no charge', st(g).join() === '0,1' && g.nm === 1, st(g).join());
    nearMiss(g);
    check('ghost: 2nd near miss → energy 2/3, no charge', st(g).join() === '0,2' && g.nm === 2, st(g).join());
    nearMiss(g);
    check('ghost: 3rd near miss → exactly ONE charge, energy reset to 0/3', st(g).join() === '1,0' && g.ghost.earned === 1, st(g).join());
    check('ghost: events were energy, energy, charge (one per near miss)', g.events.join() === 'energy,energy,charge', g.events.join());
    // Same car can never reward again (keep simulating long after it passed)
    for (let i = 0; i < 120; i++) g.update(1 / 60, none);
    check('ghost: a car that already rewarded never rewards again', st(g).join() === '1,0' && g.nm === 3 && c1.passed);
  }
  // Storage full: no overflow, cycle still resets, repeated farming stores nothing
  {
    const g = quiet(41, 1);
    for (let k = 0; k < 3; k++) nearMiss(g);
    check('full storage setup: 1/1 stored', st(g).join() === '1,0');
    nearMiss(g); nearMiss(g);
    check('full storage: energy still builds (2/3) while full', st(g).join() === '1,2');
    nearMiss(g);
    check('full storage: 3rd near miss stores NOTHING (no overflow) and resets to 0/3', st(g).join() === '1,0' && g.ghost.wasted === 1 && g.events.at(-1) === 'full', st(g).join());
    for (let k = 0; k < 6; k++) nearMiss(g);
    check('full storage: 6 more near misses → still 1 charge (no farming)', st(g).join() === '1,0' && g.ghost.wasted === 3 && g.ghost.charges <= g.ghost.capacity);
  }
  // Capacity 2: two charges can be held, never a third
  {
    const g = quiet(42, 2);
    for (let k = 0; k < 9; k++) nearMiss(g);
    check('storage 2: 9 near misses → 2 charges (cap), 1 wasted cycle, energy 0', st(g).join() === '2,0' && g.ghost.earned === 2 && g.ghost.wasted === 1);
  }
  // Using a charge frees space: the next cycle stores again
  {
    const g = quiet(43, 1);
    for (let k = 0; k < 3; k++) nearMiss(g);
    g.activateGhost(); while (g.ghost.active) g.update(1 / 60, none);
    for (let i = 0; i < 30; i++) g.update(1 / 60, none);
    for (let k = 0; k < 3; k++) nearMiss(g);
    check('after using a charge, the next 3 near misses store one again', st(g).join() === '1,0' && g.ghost.earned === 2 && g.ghost.used === 1);
  }
  // Partial energy is kept across a Ghost activation but not across runs
  {
    const g = quiet(44, 1);
    for (let k = 0; k < 3; k++) nearMiss(g);
    nearMiss(g);
    g.activateGhost(); while (g.ghost.active) g.update(1 / 60, none);
    check('energy (1/3) is kept while using a charge', st(g).join() === '0,1');
    g.startRun(45);
    check('new run: charges and energy reset to 0 (nothing carried over)', st(g).join() === '0,0');
  }
  // Collisions never reward
  {
    const g = quiet(46, 1);
    placeCar(g, 1, 20, 14);
    for (let i = 0; i < 60 * 3 && !g.crashed; i++) g.update(1 / 60, none);
    check('collision: crash gives no energy and no near miss', g.crashed && st(g).join() === '0,0' && g.nm === 0 && g.events.length === 0);
  }
  // Driving through a car while ghosted never rewards; near misses during Ghost don't count
  {
    const g = quiet(47, 1);
    for (let k = 0; k < 3; k++) nearMiss(g);
    g.activateGhost();
    const through = placeCar(g, g.player.lane, 16, 14);
    for (let i = 0; i < 60 * 1.5; i++) g.update(1 / 60, none);
    check('ghost: passing THROUGH a car → no crash, no energy, no points', !g.crashed && through.ghosted && st(g).join() === '0,0' && g.nm === 3);
    // a "late dodge" while immune is risk-free → not a successful near miss
    const g2 = quiet(48, 1);
    for (let k = 0; k < 3; k++) nearMiss(g2);
    g2.activateGhost();
    const lane = g2.player.lane; const c = placeCar(g2, lane, 22, 14);
    let dodged = false;
    for (let i = 0; i < 60 * 1.6 && !c.passed; i++) {
      const gap = c.z - g2.dist - c.len / 2 - VEHICLES.player.l / 2;
      if (!dodged && gap < (g2.speed - c.v) * 0.4) { q.push({ dir: lane > 0 ? 'left' : 'right', recv: 0 }); dodged = true; }
      g2.update(1 / 60, lanes);
    }
    check('ghost: a dodge while immune does not count (no energy, no points)', st(g2).join() === '0,0' && g2.nm === 3 && g2.ghost.active);
  }
  // Unlocking capacity never awards a charge
  {
    const g = quiet(49, 1);
    g.setGhostCapacity(3);
    check('raising storage mid-run never awards a charge', st(g).join() === '0,0' && g.ghost.capacity === 3);
    g.setGhostCapacity(9);
    check('storage can never exceed 3', g.ghost.capacity === 3);
    const g2 = quiet(50, 3); for (let k = 0; k < 9; k++) nearMiss(g2);
    g2.setGhostCapacity(1);
    check('lowering storage clamps held charges (never above storage)', g2.ghost.charges === 1);
  }
  // Activation rules
  {
    const g = quiet(51, 1);
    check('activation: no charge → refused', g.activateGhost() === false && !g.ghost.active);
    for (let k = 0; k < 3; k++) nearMiss(g);
    check('activation: consumes exactly one charge', g.activateGhost() === true && g.ghost.charges === 0 && g.ghost.used === 1);
    check('activation: refused while already active', g.activateGhost() === false && g.ghost.used === 1);
    let frames = 1;
    while (g.ghost.active && frames < 600) { g.update(1 / 60, none); frames++; }
    check('ghost lasts ~1.8 s', Math.abs(frames / 60 - GH.durationSec) <= 2 / 60, `${(frames / 60).toFixed(3)} s`);
    placeCar(g, g.player.lane, 20, 14);
    for (let i = 0; i < 60 * 3 && !g.crashed; i++) g.update(1 / 60, none);
    check('after expiry, collisions crash again', g.crashed);
    const g3 = quiet(52, 1); for (let k = 0; k < 3; k++) nearMiss(g3);
    g3.mode = 'over';
    check('activation: refused after game over', g3.activateGhost() === false && g3.ghost.charges === 1);
    g3.mode = 'crash';
    check('activation: refused during the crash', g3.activateGhost() === false);
    g3.attract(1);
    check('activation: refused on the start screen', g3.activateGhost() === false);
  }
  // Grace: ending inside a car
  {
    const graceRun = (closing) => {
      const g = quiet(53, 1); for (let k = 0; k < 3; k++) nearMiss(g);
      g.activateGhost();
      while (g.ghost.left > 0.15) g.update(1 / 60, none);
      placeCar(g, g.player.lane, 3, g.speed - closing, 'truck');
      let grace = 0;
      for (let i = 0; i < 60 * 3 && !g.crashed; i++) { g.update(1 / 60, none); grace = Math.max(grace, g.ghost.grace); }
      return { crashed: g.crashed, grace };
    };
    const real = graceRun(15), slow = graceRun(4);
    check('ghost ending inside a truck (realistic speed) → stays ghosted until clear', !real.crashed && real.grace > 0, `grace ${real.grace.toFixed(2)} s`);
    check('grace capped at 0.8 s — never unlimited', slow.crashed && slow.grace <= GH.maxGraceSec + 1 / 60, `grace ${slow.grace.toFixed(2)} s`);
  }
}

// ---------- 7. GHOST storage progression rules ----------
{
  const PH = CONFIG.ghost;
  const cap = (s) => capacityFor(s, PH.unlocks, PH.maxCapacity);
  check('progression: new player = storage 1', cap(0) === 1);
  check('progression: 9,999 career → still 1', cap(9999) === 1);
  check('progression: 10,000 career → 2', cap(10000) === 2);
  check('progression: 29,999 → 2, 30,000 → 3', cap(29999) === 2 && cap(30000) === 3);
  check('progression: never above 3, however high', cap(1e9) === 3 && capacityFor(1e9, [...PH.unlocks, { charges: 5, careerScore: 50000 }], PH.maxCapacity) === 3);
  check('progression: next milestone reported', nextUnlock(1, PH.unlocks, 3).careerScore === 10000 && nextUnlock(2, PH.unlocks, 3).careerScore === 30000 && nextUnlock(3, PH.unlocks, 3) === null);
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
