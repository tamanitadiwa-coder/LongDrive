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
import { speedAt as mSpeedAt, createDrive } from '../mobile/src/engine/drive.ts';
import { CONFIG as MCONFIG, GARAGE as MGARAGE } from '../mobile/src/engine/config.generated.ts';
import { GARAGE } from '../js/config.js';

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
  let same = true;
  for (let t = 0; t < 600; t += 0.37) if (webSpeedAt(t) !== mSpeedAt(t)) same = false;
  ok('speed: curve identical (108 → 209 km/h)', same);
  const d = createDrive('run', null, { laneChangeSec: 0.17, l: 4.56 });
  let dist = 0, rt = 0;
  for (let i = 0; i < 3600; i++) { d.step(1 / 60); rt += 1 / 60; dist += webSpeedAt(rt) * (1 / 60); }
  ok('drive: 60 s distance identical to the browser game\'s stepping', Math.abs(d.dist - dist) < 1e-9, `${d.dist} vs ${dist}`);
  // exact integral of the curve over 60 s: 30·60 + 28·(60 − 95·(1 − e^(−60/95))) ≈ 2234.6 m
  const exact = 30 * 60 + 28 * (60 - 95 * (1 - Math.exp(-60 / 95)));
  ok('drive: 60 s distance matches the exact integral within 0.5 m', Math.abs(d.dist - exact) < 0.5, `${d.dist} vs ${exact}`);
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
