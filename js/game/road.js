// LongDrive — the road surface.
//
// Straight road in perspective: asphalt, worn wheel tracks, world-anchored
// patches and joints (so the surface visibly travels without a repeating
// tile), clean white lane dashes and the lime edge lines.

import { hash01 } from './rng.js';

const DASH_PERIOD = 10;
const DASH_LEN = 3.4;
const PATCH_SEG = 6;

export function createRoad(view, cfg) {
  const LW = cfg.laneWidth;
  let asphalt = null; // gradient, rebuilt on resize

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

    // Lane dashes (two boundaries)
    ctx.fillStyle = 'rgba(242,243,240,0.94)';
    ctx.beginPath();
    const k0 = Math.floor((dist + d0) / DASH_PERIOD) - 1;
    const k1 = Math.ceil((dist + d1) / DASH_PERIOD);
    for (let k = k0; k <= k1; k++) {
      const dA = k * DASH_PERIOD - dist;
      const dB = dA + DASH_LEN;
      if (dB < d0 || dA > d1) continue;
      const a = Math.max(dA, d0);
      const b = Math.min(dB, d1);
      quad(ctx, -LW / 2 - 0.075, -LW / 2 + 0.075, a, b);
      quad(ctx, LW / 2 - 0.075, LW / 2 + 0.075, a, b);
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
