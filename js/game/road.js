// LongDrive — the road surface.
//
// Straight road in perspective: asphalt, worn wheel tracks, world-anchored
// patches and joints (so the surface visibly travels without a repeating
// tile), clean white lane dashes and the lime edge lines.

import { hash01 } from './rng.js';

const DASH_PERIOD = 10;
const DASH_LEN = 3.4;
const PATCH_SEG = 6;

// Asphalt grain: a small world-anchored noise texture (made once), drawn in
// perspective as thin horizontal bands so the aggregate visibly travels
// with the road instead of sitting on the screen.
const GRAIN_W = 256, GRAIN_H = 512, GRAIN_M = 18; // texture covers 18 m of road
function makeGrain() {
  const c = document.createElement('canvas');
  c.width = GRAIN_W;
  c.height = GRAIN_H;
  const g = c.getContext('2d');
  const img = g.createImageData(GRAIN_W, GRAIN_H);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < GRAIN_W * GRAIN_H; i++) {
    const r = rnd();
    const o = i * 4;
    if (r < 0.10) { img.data[o] = img.data[o + 1] = img.data[o + 2] = 255; img.data[o + 3] = 10 + rnd() * 16; }
    else if (r < 0.24) { img.data[o + 3] = 12 + rnd() * 22; }
  }
  g.putImageData(img, 0, 0);
  return c;
}

export function createRoad(view, cfg) {
  const LW = cfg.laneWidth;
  let asphalt = null; // gradient, rebuilt on resize
  let grain = null;

  // Pre-built colour strings (no per-frame allocation)
  const LIGHT = ['rgba(255,255,255,0.012)', 'rgba(255,255,255,0.02)', 'rgba(255,255,255,0.028)'];
  const DARK = ['rgba(0,0,0,0.035)', 'rgba(0,0,0,0.055)', 'rgba(0,0,0,0.075)'];

  function resize(ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, view.H);
    g.addColorStop(0, '#2c2d2f');
    g.addColorStop(0.45, '#363739');
    g.addColorStop(0.8, '#3e3f41');
    g.addColorStop(1, '#38393b');
    asphalt = g;
    if (!grain) grain = makeGrain();
  }

  function renderGrain(ctx, dist, half) {
    // Bands ~10 px tall on screen, each mapped to its own slice of road.
    const yTop = Math.max(0, view.y(view.dTop));
    const band = 10;
    for (let y = view.H; y > yTop; y -= band) {
      const y0 = Math.max(yTop, y - band);
      const dNear = view.dAt(y);
      const dFar = view.dAt(y0);
      const p = view.K / (view.K + (dNear + dFar) / 2);
      const w = half * 2 * view.pxPerM * p;
      let v0 = (((dist + dNear) / GRAIN_M) % 1 + 1) % 1;
      let v1 = v0 + (dFar - dNear) / GRAIN_M;
      if (v1 >= 1) { v0 -= 1; v1 -= 1; }
      if (v0 < 0) v0 = 0; // a band straddling the seam just stretches slightly
      const sy = GRAIN_H * (1 - v1), sh = GRAIN_H * (v1 - v0);
      if (sh <= 0) continue;
      ctx.drawImage(grain, 0, sy, GRAIN_W, sh, view.W / 2 - w / 2, y0, w, y - y0);
    }
  }

  function quad(ctx, latA, latB, dA, dB) {
    const pa = view.K / (view.K + dA);
    const pb = view.K / (view.K + dB);
    const ya = view.Yh + (view.Yp - view.Yh) * pa;
    const yb = view.Yh + (view.Yp - view.Yh) * pb;
    const cx = view.W * 0.5;
    const k = view.pxPerM;
    ctx.moveTo(cx + latA * k * pa, ya);
    ctx.lineTo(cx + latB * k * pa, ya);
    ctx.lineTo(cx + latB * k * pb, yb);
    ctx.lineTo(cx + latA * k * pb, yb);
    ctx.closePath();
  }

  function render(ctx, dist) {
    if (!asphalt) resize(ctx);
    const d0 = view.dBottom - 1;
    const d1 = view.dTop + 1;
    const half = view.roadHalf;
    const asphaltHalf = half + 1.15;

    // Asphalt
    ctx.fillStyle = asphalt;
    ctx.beginPath();
    quad(ctx, -asphaltHalf, asphaltHalf, d0, d1);
    ctx.fill();

    // Fine aggregate, travelling with the road
    renderGrain(ctx, dist, asphaltHalf);

    // Edges of the carriageway slightly darker (shoulders)
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath();
    quad(ctx, -asphaltHalf, -half + 0.1, d0, d1);
    quad(ctx, half - 0.1, asphaltHalf, d0, d1);
    ctx.fill();

    // Worn wheel tracks along each lane
    ctx.fillStyle = 'rgba(0,0,0,0.075)';
    ctx.beginPath();
    for (let lane = -1; lane <= 1; lane++) {
      const c = lane * LW;
      quad(ctx, c - 1.08, c - 0.6, d0, d1);
      quad(ctx, c + 0.6, c + 1.08, d0, d1);
    }
    ctx.fill();

    // Surface patches — anchored to the road, never repeating as a tile
    const s0 = Math.floor((dist + d0) / PATCH_SEG);
    const s1 = Math.ceil((dist + d1) / PATCH_SEG);
    for (let tone = 0; tone < 6; tone++) {
      ctx.fillStyle = tone < 3 ? LIGHT[tone] : DARK[tone - 3];
      ctx.beginPath();
      for (let s = s0; s <= s1; s++) {
        const h = hash01(s, 11);
        if (h > 0.62) continue;
        if (Math.floor(hash01(s, 23) * 6) !== tone) continue;
        const lat = (hash01(s, 37) - 0.5) * (half * 2 - 2.5);
        const w = 0.25 + hash01(s, 41) * 1.6;
        const z0 = s * PATCH_SEG + hash01(s, 53) * 2;
        const len = 3 + hash01(s, 59) * 9;
        quad(ctx, lat - w / 2, lat + w / 2, z0 - dist, z0 + len - dist);
      }
      ctx.fill();
    }

    // Transverse joints every 36 m (subtle seams crossing the road)
    ctx.fillStyle = 'rgba(0,0,0,0.13)';
    ctx.beginPath();
    const j0 = Math.floor((dist + d0) / 36);
    const j1 = Math.ceil((dist + d1) / 36);
    for (let j = j0; j <= j1; j++) {
      const d = j * 36 - dist;
      quad(ctx, -half, half, d, d + 0.12);
    }
    ctx.fill();

    // Lane dashes (two boundaries): a soft paint edge under a crisp core,
    // and slightly uneven wear from dash to dash (two batches, no per-dash state).
    const k0 = Math.floor((dist + d0) / DASH_PERIOD) - 1;
    const k1 = Math.ceil((dist + d1) / DASH_PERIOD);
    for (let pass = 0; pass < 3; pass++) {
      const wHalf = pass === 0 ? 0.11 : 0.075;
      ctx.fillStyle = pass === 0 ? 'rgba(242,243,240,0.10)' : pass === 1 ? 'rgba(242,243,240,0.93)' : 'rgba(226,228,224,0.80)';
      ctx.beginPath();
      for (let k = k0; k <= k1; k++) {
        if (pass > 0 && (hash01(k, 71) < 0.3 ? 2 : 1) !== pass) continue;
        const dA = k * DASH_PERIOD - dist;
        const dB = dA + DASH_LEN;
        if (dB < d0 || dA > d1) continue;
        const a = Math.max(dA, d0);
        const b = Math.min(dB, d1);
        quad(ctx, -LW / 2 - wHalf, -LW / 2 + wHalf, a, b);
        quad(ctx, LW / 2 - wHalf, LW / 2 + wHalf, a, b);
      }
      ctx.fill();
    }
    // Raised reflective markers between the dashes (catch the light)
    ctx.fillStyle = 'rgba(255,250,235,0.55)';
    ctx.beginPath();
    for (let k = k0; k <= k1; k++) {
      const dm = k * DASH_PERIOD + DASH_LEN + (DASH_PERIOD - DASH_LEN) / 2 - dist;
      if (dm < d0 || dm > d1 || (k & 1)) continue;
      quad(ctx, -LW / 2 - 0.05, -LW / 2 + 0.05, dm, dm + 0.12);
      quad(ctx, LW / 2 - 0.05, LW / 2 + 0.05, dm, dm + 0.12);
    }
    ctx.fill();

    // Lime edge lines — the one accent colour, kept restrained
    ctx.fillStyle = 'rgba(198,255,0,0.55)';
    ctx.beginPath();
    quad(ctx, -half - 0.06, -half + 0.06, d0, d1);
    quad(ctx, half - 0.06, half + 0.06, d0, d1);
    ctx.fill();
  }

  return { render, resize };
}
