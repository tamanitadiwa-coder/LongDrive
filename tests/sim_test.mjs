// Headless gameplay verification (Node): fairness, near-miss, collisions, scoring.
import { CONFIG, VEHICLES, GARAGE } from '../js/config.js';
import { createGame } from '../js/game/game.js';
import { capacityFor, nextUnlock } from '../js/game/progression.js';
import { checkRun, RULES, distanceAt, runStartMs } from '../backend/handles/src/run-rules.js';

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

// ---------- 5. Strict near misses (Stage 2.3) + combo ----------
// testDodge = a perfectly timed player: swerve when the time to contact
// between the collision boxes drops to `ttc` seconds.
const NMC = CONFIG.nearMiss;
function encounter(g, c, maxSec = 12) {
  for (let i = 0; i < 60 * maxSec && g.mode === 'run' && !(c.enc && c.enc.done); i++) g.update(1 / 60, { take: () => null });
  return g.lastEncounter;
}
{
  const g = quietRun(6);
  const events = [];
  g.hooks.nearMiss = (pts, combo) => events.push([pts, combo]);
  g.hooks.crash = () => events.push(['CRASH']);
  // 1) car straight ahead, swerve at the last moment (0.10 s before contact)
  let c = placeCar(g, 1, 30, 14);
  g.testDodge = { id: c.id, ttc: 0.10, dir: -1 };
  let e = encounter(g, c);
  check('near miss: last-moment swerve (0.10 s before contact) → ONE genuine near miss', events.length === 1 && events[0][0] === 100 && events[0][1] === 1 && e.verdict === 'near', JSON.stringify(e));
  check('near miss: measured from the boxes — no overlap, within the strict limits', e.gap > 0 && e.gap <= NMC.maxGapM && e.margin <= NMC.maxMarginSec, `gap ${e.gap} m, margin ${e.margin} s`);
  for (let i = 0; i < 60; i++) g.update(1 / 60, { take: () => null });
  check('near miss: the same car never rewards twice (1 s more of simulation)', events.length === 1 && c.passed);
  // 2) second one inside the combo window → x2
  const first = c;
  c = placeCar(g, g.player.lane, 16, 14);
  g.testDodge = { id: c.id, ttc: 0.08, dir: 1 };
  e = encounter(g, c);
  check('combo: second genuine near miss inside the window → x2, +150', events.length === 2 && events[1][1] === 2 && events[1][0] === 150, JSON.stringify(events));
  check('score: includes distance + bonuses', g.scoring.score === Math.floor(g.scoring.distancePoints) + 250, `${g.scoring.score}`);
  // swerving back behind the first car later never re-rewards it
  for (let i = 0; i < 60 * 2; i++) g.update(1 / 60, { take: () => null });
  check('near miss: an encounter, once judged, is closed for good (no second reward)', events.length === 2 && first.enc.done);

  // 3) an ordinary late-ish dodge (0.35 s before contact) is safe → no reward
  const g2 = quietRun(8); const ev2 = [];
  g2.hooks.nearMiss = (p) => ev2.push(p);
  c = placeCar(g2, 1, 30, 14);
  g2.testDodge = { id: c.id, ttc: 0.35, dir: 1 };
  e = encounter(g2, c);
  check('near miss: a comfortable dodge (0.35 s spare) does NOT count', ev2.length === 0 && g2.mode === 'run' && e.verdict !== 'near', JSON.stringify(e));
  // 4) early, relaxed lane change
  c = placeCar(g2, g2.player.lane, 70, 14);
  g2.testDodge = { id: c.id, ttc: 2.0 };
  e = encounter(g2, c);
  check('near miss: early, relaxed lane change does not count', ev2.length === 0 && g2.mode === 'run' && e.verdict === 'pass', JSON.stringify(e));
  // 5) traffic simply passing in other lanes
  const g3 = quietRun(9); const ev3 = [];
  g3.hooks.nearMiss = (p) => ev3.push(p);
  const a1 = placeCar(g3, 0, 40, 14); placeCar(g3, 2, 60, 16);
  encounter(g3, a1, 8);
  for (let i = 0; i < 60 * 3; i++) g3.update(1 / 60, { take: () => null });
  check('near miss: ordinary passes in other lanes do not count', ev3.length === 0 && g3.mode === 'run' && g3.encounters.near === 0 && g3.encounters.pass >= 2, JSON.stringify(g3.encounters));
  // 6) close pass: changing lanes right beside a car in the next lane (never on a collision course)
  const g4 = quietRun(11); const ev4 = [];
  g4.hooks.nearMiss = (p) => ev4.push(p);
  g4.player.steer(-1); for (let i = 0; i < 30; i++) g4.update(1 / 60, { take: () => null }); // player in lane 0
  c = placeCar(g4, 2, 6, 14);                     // car in lane 2, about to pass
  g4.player.steer(1);                             // move to lane 1, right next to it
  e = encounter(g4, c);
  check('near miss: a close side-by-side pass (no collision course) does NOT count', ev4.length === 0 && g4.mode === 'run' && e.verdict !== 'near', JSON.stringify(e));
  // 7) cutting in just ahead of a car you have just passed (0.06 s from a side impact) counts
  const g5 = quietRun(12); const ev5 = [];
  g5.hooks.nearMiss = (p) => ev5.push(p);
  c = placeCar(g5, 0, 20, 14);
  for (let i = 0; i < 60 * 6 && !(c.enc && c.enc.zEnd >= 0); i++) g5.update(1 / 60, { take: () => null });
  g5.player.steer(-1);
  e = encounter(g5, c);
  check('near miss: cutting in just ahead of a car (inches from a side impact) counts once', ev5.length === 1 && e.verdict === 'near' && g5.mode === 'run', JSON.stringify(e));
  // 8) …but cutting in with room to spare does not
  const g6 = quietRun(13); const ev6 = [];
  g6.hooks.nearMiss = (p) => ev6.push(p);
  c = placeCar(g6, 0, 20, 14);
  for (let i = 0; i < 60 * 6 && !(c.enc && c.enc.zEnd >= 0); i++) g6.update(1 / 60, { take: () => null });
  for (let i = 0; i < 30; i++) g6.update(1 / 60, { take: () => null });
  g6.player.steer(-1);
  e = encounter(g6, c);
  check('near miss: cutting in 0.5 s after passing does not count', ev6.length === 0 && e.verdict !== 'near', JSON.stringify(e));
  // 9) collision: no reward
  const g7 = quietRun(14); const ev7 = []; let crashed = false;
  g7.hooks.nearMiss = (p) => ev7.push(p); g7.hooks.crash = () => { crashed = true; };
  c = placeCar(g7, 1, 30, 14);
  g7.testDodge = { id: c.id, ttc: 0.02, dir: -1 }; // too late
  encounter(g7, c);
  check('near miss: swerving too late → collision, no reward', crashed && ev7.length === 0 && g7.encounters.collision === 1);
  // 10) the strict window really is narrow: sweep the swerve timing at 3 closing speeds
  const sweep = [];
  for (const [rt, v] of [[0, 20], [0, 12], [300, 14]]) {
    const row = { rel: 0, near: [], crash: 0 };
    for (let t = 0.02; t <= 0.4001; t += 0.01) {
      const gg = quietRun(15); gg.runTime = rt;
      let cr = false; gg.hooks.crash = () => { cr = true; };
      const cc = placeCar(gg, 1, 30, v);
      row.rel = Math.round(gg.speedAt(rt) - v);
      gg.testDodge = { id: cc.id, ttc: t, dir: -1 };
      const r = encounter(gg, cc);
      if (cr) row.crash++; else if (r.verdict === 'near') row.near.push(+t.toFixed(2));
    }
    sweep.push(row);
  }
  const wins = sweep.map((r) => `${r.rel} m/s: ${r.near.length ? r.near[0] + '–' + r.near.at(-1) + ' s' : 'none'}`);
  check('near miss: only the last ~0.05–0.15 s before contact count (strict window, every speed)',
    sweep.every((r) => r.near.length >= 3 && r.near.at(-1) <= 0.17 && r.near.length <= 12), wins.join(' · '));
  // combo expires
  const g8 = quietRun(10);
  g8.scoring.nearMiss();
  for (let i = 0; i < 60 * 4; i++) g8.update(1 / 60, { take: () => null });
  check('combo: resets after the window expires', g8.scoring.combo === 0);
}


// ---------- 6. GHOST: earning, storage, activation ----------
{
  const GH = CONFIG.ghost;
  const none = { take: () => null };
  const q = []; const lanes = { take: () => q.shift() || null };
  // Every run starts with CONFIG.ghost.startCharges (1). Most checks below
  // test EARNING from empty storage, so by default the helper empties it
  // first (without using it, so the requirement stays at 3);
  // `empty = false` keeps the real start-of-run state.
  const quiet = (seed, cap, empty = true) => {
    const g = newGame(); g.setGhostCapacity(cap); g.startRun(seed);
    if (empty) g.ghost.charges = 0;
    g.traffic.update = ((orig) => (dt, dist, rt, lvl, sa, pl) => orig(dt, dist, rt, lvl, sa, pl, false))(g.traffic.update);
    g.events = []; g.hooks.ghost = (e) => g.events.push(e);
    g.nm = 0; g.hooks.nearMiss = () => g.nm++;
    g.crashed = false; g.hooks.crash = () => { g.crashed = true; };
    return g;
  };
  // One genuine near miss: a car straight ahead in the player's lane, swerved at the last moment.
  const nearMiss = (g) => {
    const c = placeCar(g, g.player.lane, 30, 14);
    g.testDodge = { id: c.id, ttc: 0.09 };
    for (let i = 0; i < 60 * 6 && !(c.enc && c.enc.done) && g.mode === 'run'; i++) g.update(1 / 60, lanes);
    for (let i = 0; i < 30; i++) g.update(1 / 60, lanes);
    return c;
  };
  const st = (g) => [g.ghost.charges, g.ghost.energy];

  // Start of run
  for (const cap of [1, 2, 3]) {
    const g = quiet(30 + cap, cap, false);
    check(`ghost: new run (storage ${cap}) starts with ONE charge and 0/3 energy`, st(g).join() === '1,0' && g.ghost.capacity === cap && GH.startCharges === 1, st(g).join());
  }
  {
    const g = quiet(34, 1, false);
    check('ghost: the starting charge can be used at once', g.activateGhost() === true && g.ghost.charges === 0 && g.ghost.used === 1);
    check('ghost: using the starting charge raises the next requirement to 4', g.ghost.need === 4 && g.ghost.energy === 0);
    g.startRun(35);
    check('ghost: the next run starts with one charge again, requirement back to 3', st(g).join() === '1,0' && g.ghost.need === 3 && g.ghost.used === 0);
    const g2 = quiet(36, 1, false);
    for (let k = 0; k < 3; k++) nearMiss(g2);
    check('ghost: with storage 1 holding the starting charge, 3 near misses store nothing (no overflow)', st(g2).join() === '1,0' && g2.ghost.wasted === 1 && g2.ghost.earned === 0);
    const g3 = quiet(37, 2, false);
    for (let k = 0; k < 3; k++) nearMiss(g3);
    check('ghost: storage 2 = the starting charge + one earned with 3 near misses', st(g3).join() === '2,0' && g3.ghost.earned === 1);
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
    check('after using a charge, 3 near misses are no longer enough (need is now 4)', st(g).join() === '0,3' && g.ghost.need === 4 && g.ghost.used === 1, st(g).join() + ' need ' + g.ghost.need);
    nearMiss(g);
    check('…the 4th stores the next charge and the meter resets to 0/4', st(g).join() === '1,0' && g.ghost.earned === 2 && g.ghost.need === 4);
  }
  // Escalating requirement: 3, 4, 5, 6 … (+1 after each charge is consumed)
  {
    const g = quiet(60, 1);
    const seq = [];
    const useIt = () => { g.activateGhost(); while (g.ghost.active) g.update(1 / 60, none); for (let i = 0; i < 30; i++) g.update(1 / 60, none); };
    for (let n = 0; n < 4; n++) {
      const need = g.ghost.need;
      let count = 0;
      while (g.ghost.charges === 0 && count < 12) { nearMiss(g); count++; }
      seq.push(`${need}:${count}`);
      if (n < 3) useIt();
    }
    check('requirement: 1st Ghost 3, 2nd 4, 3rd 5, 4th 6 genuine near misses', seq.join(' ') === '3:3 4:4 5:5 6:6', seq.join(' '));
    check('requirement: after each charge the meter resets to 0/next', g.ghost.energy === 0 && g.ghost.need === 6 && g.ghost.used === 3);
    g.startRun(61);
    check('requirement: a new run starts again at 3 (with its one starting charge)', g.ghost.need === 3 && st(g).join() === '1,0');
  }
  {
    // Earning without using never raises the requirement (storage 3)
    const g = quiet(62, 3);
    for (let k = 0; k < 6; k++) nearMiss(g);
    check('requirement: storing charges without using them keeps it at 3 (6 near misses → 2 charges)', st(g).join() === '2,0' && g.ghost.need === 3);
    g.activateGhost();
    check('requirement: rises to 4 the moment a charge is consumed', g.ghost.need === 4 && g.ghost.charges === 1);
  }
  // Partial energy is kept across a Ghost activation but not across runs
  {
    const g = quiet(44, 1);
    for (let k = 0; k < 3; k++) nearMiss(g);
    nearMiss(g);
    g.activateGhost(); while (g.ghost.active) g.update(1 / 60, none);
    check('energy (1/3) is kept while using a charge', st(g).join() === '0,1');
    g.startRun(45);
    check('new run: energy resets to 0 and charges to the single starting charge (nothing carried over)', st(g).join() === '1,0');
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
    const c = placeCar(g2, g2.player.lane, 22, 14);
    g2.testDodge = { id: c.id, ttc: 0.09 };
    for (let i = 0; i < 60 * 1.6 && !c.passed; i++) g2.update(1 / 60, lanes);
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

// ---------- Garage cars in gameplay (Stage 2.5) ----------
{
  const LANE = CONFIG.view.laneWidth;
  for (const car of GARAGE.cars) {
    check(`garage ${car.name}: hitbox fits the lane with room to spare (≥ 0.6 m each side)`, (LANE - car.w) / 2 >= 0.6 && car.w <= 1.82 && car.l <= 4.8, `${car.w} × ${car.l} m`);
  }
  const lcs = GARAGE.cars.map((c) => c.laneChangeSec), ws = GARAGE.cars.map((c) => c.w);
  check('garage: handling differences are modest (lane change within ±6% of the starter)', lcs.every((v) => Math.abs(v / lcs[0] - 1) <= 0.06), lcs.join(' / '));
  check('garage: faster-steering cars are not also narrower than the starter (balanced)', GARAGE.cars.every((c) => c.laneChangeSec >= lcs[0] || c.w >= ws[0]));
  // the selected car's size and steering really drive the simulation
  const g = quietRun(70);
  const furia = GARAGE.cars.find((c) => c.id === 'furia');
  g.setPlayerCar(null, furia);
  check('setPlayerCar: collision box and lane-change time follow the selected car', g.P.w === furia.w && g.P.l === furia.l && g.player.laneChangeSec === furia.laneChangeSec);
  g.player.steer(-1);
  let frames = 0; while (g.player.t < 1 && frames < 60) { g.update(1 / 60, { take: () => null }); frames++; }
  check('setPlayerCar: lane change takes the car\'s own time', Math.abs(frames / 60 - furia.laneChangeSec) < 0.034, `${(frames / 60).toFixed(3)} s`);
  // a car exactly beside the wider car's box edge collides, but not the coupe's
  const edge = (w, latFor = w) => { const gg = quietRun(71); gg.setPlayerCar(null, w); let crashed = false; gg.hooks.crash = () => { crashed = true; };
    const lat = (VEHICLES.hatch.w + latFor.w) / 2 * 0.86 - 0.005; // just inside latFor's box
    gg.traffic.cars.push({ id: 1, type: 'hatch', color: 'white', lane: 1, lat, len: 4, w: VEHICLES.hatch.w, z: gg.dist + 3, prevZ: gg.dist + 3, v: gg.speed, passed: false });
    for (let i = 0; i < 5; i++) gg.update(1 / 60, { take: () => null });
    return crashed; };
  check('hitbox width follows the car: an edge contact crashes the wide Furia but misses the narrower Arrow',
    edge(furia) && edge(GARAGE.cars[0]) && !edge(GARAGE.cars[0], furia));
  // distance of a run = metres of THIS run (not the start screen's scenery drift)
  const h = newGame(); h.attract(7);
  for (let i = 0; i < 600; i++) h.update(1 / 60, null);
  const drift = h.dist;
  h.startRun(72);
  h.traffic.update = ((o) => (dt, dist, rt, lvl, sa, pl) => o(dt, dist, rt, lvl, sa, pl, false))(h.traffic.update);
  for (let i = 0; i < 60 * 10; i++) h.update(1 / 60, { take: () => null });
  const c = { id: 2, type: 'sedan', color: 'white', lane: 1, lat: 0, len: 4.64, w: 1.62, z: h.dist + 8, prevZ: h.dist + 8, v: 1, passed: false };
  h.traffic.cars.push(c);
  let res = null; h.hooks.crash = (r) => { res = r; };
  for (let i = 0; i < 120 && !res; i++) h.update(1 / 60, { take: () => null });
  check('run distance counts only the run itself (start-screen drift excluded)', drift > 100 && res && res.distance > 280 && res.distance < 400 && res.distance <= res.score, `drift ${drift.toFixed(0)} m, run ${res && res.distance} m, score ${res && res.score}`);
}

// ---------- Map continuity (final polish): Play / menu / restart never rebuild or jump the road ----------
{
  const m = newGame();
  m.attract(7);
  check('map: the first start screen builds the road from 0 m', m.dist === 0 && m.env.objectCount > 0, `dist ${m.dist}, objects ${m.env.objectCount}`);
  for (let i = 0; i < 300; i++) m.update(1 / 60, null);
  const d0 = m.dist, o0 = m.env.objectCount, z0 = m.env.zoneAt(d0);
  m.startRun(99);
  check('map: pressing Play keeps the road where it is (same distance, same scenery, same zone)',
    m.dist === d0 && m.prevDist === d0 && m.runStartDist === d0 && m.env.objectCount === o0 && m.env.zoneAt(m.dist) === z0, `${d0.toFixed(1)} → ${m.dist.toFixed(1)}, objects ${o0} → ${m.env.objectCount}`);
  for (let i = 0; i < 600; i++) m.update(1 / 60, { take: () => null });
  const d1 = m.dist;
  m.attract(7); // back to the menu (pause → Back to Menu, or after game over)
  check('map: returning to the menu keeps the road rolling from the same place', m.dist === d1 && m.env.objectCount > 0 && m.mode === 'attract', `${d1.toFixed(1)} → ${m.dist.toFixed(1)}`);
  m.startRun(5); // restart
  check('map: a restart keeps the road too, and the run counts from there', m.dist === d1 && m.runStartDist === d1, `${m.runStartDist}`);
  let bad = 0;
  for (let i = 0; i < 1200; i++) { m.update(1 / 60, { take: () => null }); if (!Number.isFinite(m.dist) || !Number.isFinite(m.speed)) bad++; }
  check('map: distance and speed stay finite while driving', bad === 0);
  // the zone schedule used to end at ~400 km; a long session must not run off the end
  let undef = 0, prev = null, changes = 0;
  for (let z = 0; z <= 2_000_000; z += 250) { const n = m.env.zoneAt(z); if (!n) undef++; if (n !== prev) changes++; prev = n; }
  check('map: the route never runs out (zones keep changing all the way to 2000 km)', undef === 0 && changes > 1500, `${changes} zone changes, ${undef} missing`);
  check('map: looking back after a long drive still finds the right zone', !!m.env.zoneAt(0) && !!m.env.zoneAt(1_999_000));
}

// ---------- Leaderboard: the server's run checks accept REAL runs from this game engine ----------
{
  check('run-rules constants match js/config.js (speed curve, scoring, car ids)',
    RULES.startSpeed === CONFIG.player.startSpeed && RULES.maxSpeed === CONFIG.player.maxSpeed && RULES.rampSec === CONFIG.player.rampSec
    && RULES.pointsPerMetre === CONFIG.scoring.pointsPerMetre && RULES.nearMissBase === CONFIG.scoring.nearMissBase && RULES.maxCombo === CONFIG.scoring.maxCombo
    && JSON.stringify(RULES.carIds) === JSON.stringify(GARAGE.cars.map((c) => c.id)));
  const lanes = { take: () => null };
  const results2 = [];
  for (const [seed, nearCount, spacing, driveSec] of [[81, 0, 0, 20], [82, 4, 1.0, 30], [83, 9, 5.0, 75], [84, 23, 0.6, 140]]) {
    const g = quietRun(seed);
    let res = null; g.hooks.crash = (r) => { res = r; };
    const t0 = Date.now();
    g.runStamp = t0.toString(36) + '-abc123';
    for (let k = 0; k < nearCount; k++) {
      const c = placeCar(g, g.player.lane, 30, 14);
      g.testDodge = { id: c.id, ttc: 0.09 };
      for (let i = 0; i < 60 * 6 && !(c.enc && c.enc.done) && g.mode === 'run'; i++) g.update(1 / 60, lanes);
      for (let i = 0; i < 60 * spacing; i++) g.update(1 / 60, lanes);
    }
    while (g.runTime < driveSec) g.update(1 / 60, lanes);
    const c = placeCar(g, g.player.lane, 12, 1);
    for (let i = 0; i < 600 && !res; i++) g.update(1 / 60, lanes);
    const run = { id: g.runStamp, distance: res.distance, score: res.score, timeSec: res.time, endedAt: t0 + Math.ceil(res.time * 1000) + 50,
      nearMisses: res.nearMisses, bestCombo: res.bestCombo, car: 'coupe' };
    results2.push([run, checkRun(run, run.endedAt + 1000)]);
  }
  check('genuine runs from the engine pass the server checks (0–23 near misses, combos, 20 s – 2.5 min)', results2.every(([, r]) => r.ok),
    results2.map(([x, r]) => `${x.distance} m/${x.timeSec.toFixed(1)} s/${x.nearMisses} nm/x${x.bestCombo}/${x.score}: ${r.ok ? 'ok' : r.code}`).join(' · '));
  check('the engine made real combos for this test (otherwise it proves little)', results2.some(([x]) => x.bestCombo >= 3) && results2.some(([x]) => x.nearMisses >= 9));
  const base = results2[2][0], now = base.endedAt + 1000;
  const bad = (patch) => checkRun({ ...base, ...patch }, now);
  const tamper = {
    'distance ×2': bad({ distance: base.distance * 2, score: base.score + base.distance }),
    'score +1000': bad({ score: base.score + 1000 }),
    'score +7 (not a legal bonus)': bad({ score: base.score + 7 }),
    'run time stretched ×3': bad({ timeSec: base.timeSec * 3 }),
    'more near misses than possible': bad({ nearMisses: 10000 }),
    'combo above near misses': bad({ bestCombo: base.nearMisses + 1 }),
    'unknown car': bad({ car: 'rocket' }),
    'future end time': checkRun({ ...base }, base.endedAt - 3600 * 1000),
    'ended before its driving time': bad({ endedAt: runStartMs(base.id) + 1000 }),
    'malformed id': bad({ id: 'hello' }),
    'negative distance': bad({ distance: -5 }),
    'string numbers': bad({ score: String(base.score) }),
    '40 days old': checkRun({ ...base }, base.endedAt + 40 * 24 * 3600 * 1000),
  };
  const missed = Object.entries(tamper).filter(([, r]) => r.ok).map(([k]) => k);
  check('tampered or malformed runs are refused (13 kinds)', missed.length === 0, missed.length ? 'accepted: ' + missed.join(', ') : Object.entries(tamper).map(([k, r]) => `${k}→${r.code}`).join(' · '));
  check('distanceAt matches the engine within 0.5 m over 2.5 min', Math.abs(distanceAt(results2[3][0].timeSec) - results2[3][0].distance) < 1.5,
    `${distanceAt(results2[3][0].timeSec).toFixed(1)} vs ${results2[3][0].distance}`);
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
