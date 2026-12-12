// LongDrive — the road surface, drawn with Skia.
// Port of js/game/road.js: same asphalt gradient, world-anchored grain,
// wheel tracks, patches, joints, lane dashes, reflective markers and the
// lime edge lines. Same constants and the same hash, so a given stretch of
// road looks the same as in the browser game.
import { FilterMode, MipmapMode, AlphaType, ColorType, PaintStyle, Skia, TileMode, type SkCanvas, type SkImage, type SkPaint, type SkPathBuilder } from '@shopify/react-native-skia';
import { hash01 } from '../engine/rng';
import type { View } from '../engine/view';

const DASH_PERIOD = 10;
const DASH_LEN = 3.4;
const PATCH_SEG = 6;
const GRAIN_W = 256, GRAIN_H = 512, GRAIN_M = 18;

let grainImage: SkImage | null = null;
/** The browser game's asphalt grain, generated from the same LCG seed (made once). */
function grain(): SkImage | null {
  if (grainImage) return grainImage;
  const px = new Uint8Array(GRAIN_W * GRAIN_H * 4);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < GRAIN_W * GRAIN_H; i++) {
    const r = rnd();
    const o = i * 4;
    // Canvas ImageData stores fractional alpha by truncation: keep that.
    if (r < 0.10) { px[o] = px[o + 1] = px[o + 2] = 255; px[o + 3] = Math.floor(10 + rnd() * 16); }
    else if (r < 0.24) { px[o + 3] = Math.floor(12 + rnd() * 22); }
  }
  const data = Skia.Data.fromBytes(px);
  grainImage = Skia.Image.MakeImage(
    { width: GRAIN_W, height: GRAIN_H, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul },
    data,
    GRAIN_W * 4,
  );
  return grainImage;
}

const fill = (color: string): SkPaint => {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setStyle(PaintStyle.Fill);
  p.setColor(Skia.Color(color));
  return p;
};

export interface RoadRenderer {
  render(canvas: SkCanvas, dist: number): void;
}

export function createRoad(view: View, laneWidth: number): RoadRenderer {
  const LW = laneWidth;
  let asphaltFor = -1;
  const asphalt = Skia.Paint();
  const path: SkPathBuilder = Skia.PathBuilder.Make();
  const plain = Skia.Paint();
  plain.setAntiAlias(true);
  const pShoulder = fill('rgba(0,0,0,0.12)');
  const pTracks = fill('rgba(0,0,0,0.075)');
  const pJoint = fill('rgba(0,0,0,0.13)');
  const pDash = [fill('rgba(242,243,240,0.10)'), fill('rgba(242,243,240,0.93)'), fill('rgba(226,228,224,0.80)')];
  const pMarker = fill('rgba(255,250,235,0.55)');
  const pEdge = fill('rgba(198,255,0,0.55)');
  const pTone = [
    fill('rgba(255,255,255,0.012)'), fill('rgba(255,255,255,0.02)'), fill('rgba(255,255,255,0.028)'),
    fill('rgba(0,0,0,0.035)'), fill('rgba(0,0,0,0.055)'), fill('rgba(0,0,0,0.075)'),
  ];
  const pGrain = Skia.Paint();

  function ensureAsphalt() {
    if (asphaltFor === view.H) return;
    asphaltFor = view.H;
    asphalt.setShader(Skia.Shader.MakeLinearGradient(
      { x: 0, y: 0 }, { x: 0, y: view.H },
      ['#2c2d2f', '#363739', '#3e3f41', '#38393b'].map((c) => Skia.Color(c)),
      [0, 0.45, 0.8, 1],
      TileMode.Clamp,
    ));
  }

  function quad(latA: number, latB: number, dA: number, dB: number) {
    const pa = view.K / (view.K + dA);
    const pb = view.K / (view.K + dB);
    const ya = view.Yh + (view.Yp - view.Yh) * pa;
    const yb = view.Yh + (view.Yp - view.Yh) * pb;
    const cx = view.W * 0.5;
    const k = view.pxPerM;
    path.moveTo(cx + latA * k * pa, ya);
    path.lineTo(cx + latB * k * pa, ya);
    path.lineTo(cx + latB * k * pb, yb);
    path.lineTo(cx + latA * k * pb, yb);
    path.close();
  }
  function flush(canvas: SkCanvas, paint: SkPaint) {
    canvas.drawPath(path.detach(), paint); // detach() hands over the path and empties the builder
  }

  function renderGrain(canvas: SkCanvas, dist: number, half: number) {
    const img = grain();
    if (!img) return;
    const yTop = Math.max(0, view.y(view.dTop));
    const band = 10;
    for (let y = view.H; y > yTop; y -= band) {
      const y0 = Math.max(yTop, y - band);
      const dNear = view.dAt(y);
      const dFar = view.dAt(y0);
      const p = view.K / (view.K + (dNear + dFar) / 2);
      const w = half * 2 * view.pxPerM * p;
      let v0 = ((((dist + dNear) / GRAIN_M) % 1) + 1) % 1;
      let v1 = v0 + (dFar - dNear) / GRAIN_M;
      if (v1 >= 1) { v0 -= 1; v1 -= 1; }
      if (v0 < 0) v0 = 0;
      const sy = GRAIN_H * (1 - v1), sh = GRAIN_H * (v1 - v0);
      if (sh <= 0) continue;
      canvas.drawImageRectOptions(img, Skia.XYWHRect(0, sy, GRAIN_W, sh), Skia.XYWHRect(view.W / 2 - w / 2, y0, w, y - y0), FilterMode.Linear, MipmapMode.None, pGrain); // smoothed like the browser canvas
    }
  }

  function render(canvas: SkCanvas, dist: number) {
    ensureAsphalt();
    const d0 = view.dBottom - 1;
    const d1 = view.dTop + 1;
    const half = view.roadHalf;
    const asphaltHalf = half + 1.15;

    quad(-asphaltHalf, asphaltHalf, d0, d1);
    flush(canvas, asphalt);

    renderGrain(canvas, dist, asphaltHalf);

    quad(-asphaltHalf, -half + 0.1, d0, d1);
    quad(half - 0.1, asphaltHalf, d0, d1);
    flush(canvas, pShoulder);

    for (let lane = -1; lane <= 1; lane++) {
      const c = lane * LW;
      quad(c - 1.08, c - 0.6, d0, d1);
      quad(c + 0.6, c + 1.08, d0, d1);
    }
    flush(canvas, pTracks);

    const s0 = Math.floor((dist + d0) / PATCH_SEG);
    const s1 = Math.ceil((dist + d1) / PATCH_SEG);
    for (let tone = 0; tone < 6; tone++) {
      for (let s = s0; s <= s1; s++) {
        if (hash01(s, 11) > 0.62) continue;
        if (Math.floor(hash01(s, 23) * 6) !== tone) continue;
        const lat = (hash01(s, 37) - 0.5) * (half * 2 - 2.5);
        const w = 0.25 + hash01(s, 41) * 1.6;
        const z0 = s * PATCH_SEG + hash01(s, 53) * 2;
        const len = 3 + hash01(s, 59) * 9;
        quad(lat - w / 2, lat + w / 2, z0 - dist, z0 + len - dist);
      }
      flush(canvas, pTone[tone]);
    }

    const j0 = Math.floor((dist + d0) / 36);
    const j1 = Math.ceil((dist + d1) / 36);
    for (let j = j0; j <= j1; j++) {
      const d = j * 36 - dist;
      quad(-half, half, d, d + 0.12);
    }
    flush(canvas, pJoint);

    const k0 = Math.floor((dist + d0) / DASH_PERIOD) - 1;
    const k1 = Math.ceil((dist + d1) / DASH_PERIOD);
    for (let pass = 0; pass < 3; pass++) {
      const wHalf = pass === 0 ? 0.11 : 0.075;
      for (let k = k0; k <= k1; k++) {
        if (pass > 0 && (hash01(k, 71) < 0.3 ? 2 : 1) !== pass) continue;
        const dA = k * DASH_PERIOD - dist;
        const dB = dA + DASH_LEN;
        if (dB < d0 || dA > d1) continue;
        const a = Math.max(dA, d0);
        const b = Math.min(dB, d1);
        quad(-LW / 2 - wHalf, -LW / 2 + wHalf, a, b);
        quad(LW / 2 - wHalf, LW / 2 + wHalf, a, b);
      }
      flush(canvas, pDash[pass]);
    }
    for (let k = k0; k <= k1; k++) {
      const dm = k * DASH_PERIOD + DASH_LEN + (DASH_PERIOD - DASH_LEN) / 2 - dist;
      if (dm < d0 || dm > d1 || k & 1) continue;
      quad(-LW / 2 - 0.05, -LW / 2 + 0.05, dm, dm + 0.12);
      quad(LW / 2 - 0.05, LW / 2 + 0.05, dm, dm + 0.12);
    }
    flush(canvas, pMarker);

    quad(-half - 0.06, -half + 0.06, d0, d1);
    quad(half - 0.06, half + 0.06, d0, d1);
    flush(canvas, pEdge);
  }

  return { render };
}
