// LongDrive — roadside drawing with Skia: land and sea bands per zone,
// ground texture, surf and waves, guard rails and posts, bridge lamps,
// scenery shadows and objects. Port of the drawing half of
// js/game/environment.js (same colours, bands and hashes).
import { ClipOp, FilterMode, MipmapMode, BlendMode, Skia, type SkCanvas, type SkImage, type SkPaint, type SkPathBuilder } from '@shopify/react-native-skia';
import { hash01 } from '../engine/rng';
import { SEA, SEA_DEEP, type Environment } from '../engine/environment';
import type { View } from '../engine/view';
import { SCENERY_SVG } from './scenery.generated';
import { terrainShader } from './terrain';

const BAND = 7;

export interface SceneryArt { img: SkImage; shadow: SkImage }

/**
 * Rasterises the roadside SVGs once. The browser game uses 256 px (palms,
 * trees) and 160 px (rocks, bushes); the app sizes them for the phone's
 * screen — the largest object at `res` pixels per metre, 256–768 px — so
 * palms stay sharp on high-density screens. Silhouettes for shadows: 64 px.
 */
export function prepareScenery(res = 100): Record<string, SceneryArt> {
  const out: Record<string, SceneryArt> = {};
  for (const [name, text] of Object.entries(SCENERY_SVG)) {
    // Scenery is decoration: art that fails to load is left out (as in the
    // browser game) instead of stopping the game.
    let svg = null;
    try { svg = Skia.SVG.MakeFromString(text); } catch (_) { svg = null; }
    if (!svg) continue;
    const tall = name.startsWith('palm') || name.startsWith('tree');
    const size = Math.round(Math.max(tall ? 256 : 160, Math.min(tall ? 768 : 512, (tall ? 10.5 : 7) * res)));
    const S = 64;
    const s1 = Skia.Surface.Make(size, size);
    const s2 = Skia.Surface.Make(S, S);
    if (!s1 || !s2) continue;
    s1.getCanvas().drawSvg(svg, size, size);
    s1.flush();
    const c2 = s2.getCanvas();
    c2.drawSvg(svg, S, S);
    const black = Skia.Paint();
    black.setColor(Skia.Color('#000'));
    black.setBlendMode(BlendMode.SrcIn);
    c2.drawRect(Skia.XYWHRect(0, 0, S, S), black);
    s2.flush();
    out[name] = { img: s1.makeImageSnapshot(), shadow: s2.makeImageSnapshot() };
  }
  return out;
}

const solid = (color: string) => {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setColor(Skia.Color(color));
  return p;
};

export interface EnvironmentRenderer {
  renderGround(canvas: SkCanvas, dist: number, time: number): void;
  renderShadows(canvas: SkCanvas, dist: number): void;
  renderRails(canvas: SkCanvas, dist: number): void;
  renderObjects(canvas: SkCanvas, dist: number): void;
}

export function createEnvironmentRenderer(view: View, env: Environment, art: Record<string, SceneryArt>): EnvironmentRenderer {
  const path: SkPathBuilder = Skia.PathBuilder.Make();
  const land: SkPathBuilder = Skia.PathBuilder.Make();
  const ground = Skia.Paint();
  ground.setAntiAlias(true);
  const colour = Skia.Paint();
  colour.setAntiAlias(true);
  const pSea = solid(`rgb(${SEA[0]},${SEA[1]},${SEA[2]})`);
  const pDeep = solid(`rgb(${SEA_DEEP[0]},${SEA_DEEP[1]},${SEA_DEEP[2]})`);
  const pSurf = solid('rgba(235,245,245,0.16)');
  const pConcrete = solid('#7d8186'), pConcreteTop = solid('#a7abb0');
  const pRailShadow = solid('rgba(0,0,0,0.28)'), pRail = solid('#b4b8bd');
  const pPost = solid('#5d6167');
  const pPoleShadow = solid('rgba(0,0,0,0.2)'), pPole = solid('#2a2d31'), pLamp = solid('#e8ecef');
  const shadowPaint = Skia.Paint();
  shadowPaint.setAlphaf(0.3);
  const objPaint = Skia.Paint();
  objPaint.setAntiAlias(true);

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
  const flush = (canvas: SkCanvas, paint: SkPaint) => canvas.drawPath(path.detach(), paint);
  const squash = (d: number) => (view.Yp - view.Yh) / ((view.K + d) * view.pxPerM);

  function renderGround(canvas: SkCanvas, dist: number, time: number) {
    const d0 = view.dBottom - 2;
    const d1 = view.dTop + 2;
    const rail = env.railLat();
    const FAR = 120;
    const k0 = Math.floor((dist + d0) / BAND);
    const k1 = Math.ceil((dist + d1) / BAND);
    for (let side = -1; side <= 1; side += 2) {
      for (let k = k0; k <= k1; k++) {
        const za = k * BAND;
        const dA = Math.max(za - dist, d0);
        const dB = Math.min(za + BAND - dist + 0.4, d1);
        if (dB <= dA) continue;
        const b = env.blendAt(za + BAND * 0.5);
        const cs = side < 0 ? b.cur.left : b.cur.right;
        const ps = side < 0 ? b.prev.left : b.prev.right;
        const w = b.w;
        const shore = ps.shore + (cs.shore - ps.shore) * w;
        const lr = ps.land[0] + (cs.land[0] - ps.land[0]) * w;
        const lg = ps.land[1] + (cs.land[1] - ps.land[1]) * w;
        const lb = ps.land[2] + (cs.land[2] - ps.land[2]) * w;
        const landEnd = Math.min(rail + shore, FAR);
        colour.setColor(Skia.Color(`rgb(${lr | 0},${lg | 0},${lb | 0})`));
        quad(side * (view.roadHalf - 0.2), side * landEnd, dA, dB);
        const q = path.detach();
        land.addPath(q);
        canvas.drawPath(q, colour);
        if (landEnd < FAR) {
          quad(side * landEnd, side * (landEnd + 9), dA, dB);
          flush(canvas, pSea);
          quad(side * (landEnd + 9), side * FAR, dA, dB);
          flush(canvas, pDeep);
        }
      }
    }
    // Ground detail, in perspective, on the land only (the app's replacement for
    // the browser game's rectangular tone patches).
    const shader = terrainShader(view, dist);
    const landPath = land.detach();
    if (shader) {
      ground.setShader(shader);
      canvas.save();
      canvas.clipPath(landPath, ClipOp.Intersect, true);
      canvas.drawRect(Skia.XYWHRect(0, Math.max(0, view.y(d1)), view.W, view.H), ground);
      canvas.restore();
    }
    const W0 = Math.floor((dist + d0) / 4);
    const W1 = Math.ceil((dist + d1) / 4);
    for (let i = W0; i <= W1; i++) {
      const z = i * 4;
      const b = env.blendAt(z);
      for (let side = -1; side <= 1; side += 2) {
        const cs = side < 0 ? b.cur.left : b.cur.right;
        const ps = side < 0 ? b.prev.left : b.prev.right;
        const shore = ps.shore + (cs.shore - ps.shore) * b.w;
        if (shore > 40) continue;
        const edge = env.railLat() + shore;
        const dz = z - dist;
        if (shore > 2) {
          const hf = hash01(i, side + 7);
          const fw = 0.3 + hf * 0.9;
          const wob = Math.sin(time * 1.3 + i * 0.7) * 0.25;
          quad(side * (edge - 0.1 + wob), side * (edge + fw + wob), dz, dz + 2.5 + hf * 2);
        }
        const hw = hash01(i, side + 31);
        if (hw < 0.45) {
          const lat = edge + 3 + hash01(i, side + 53) * 30;
          const drift = (time * 0.6 + hw * 10) % 3;
          quad(side * (lat + drift), side * (lat + drift + 2 + hw * 3), dz + 1, dz + 1.12);
        }
      }
    }
    flush(canvas, pSurf);
  }

  function renderShadows(canvas: SkCanvas, dist: number) {
    const objects = env.objects;
    for (let i = objects.length - 1; i >= 0; i--) {
      const o = objects[i];
      const a = art[o.sprite];
      if (!o.shadow || !a) continue;
      const d = o.z - dist - 2.2;
      if (d < view.dBottom - 8 || d > view.dTop + 8) continue;
      const lat = o.lat + 2.6;
      const p = view.K / (view.K + d);
      const sz = o.size * view.pxPerM * p * 1.05;
      const fy = squash(d);
      const x = view.W * 0.5 + lat * view.pxPerM * p;
      const y = view.y(d);
      const n = a.shadow.width();
      canvas.drawImageRectOptions(a.shadow, Skia.XYWHRect(0, 0, n, n), Skia.XYWHRect(x - sz / 2, y - (sz * fy) / 2, sz, sz * fy), FilterMode.Linear, MipmapMode.None, shadowPaint); // smoothed like the browser canvas
    }
  }

  function renderRails(canvas: SkCanvas, dist: number) {
    const d0 = view.dBottom - 2;
    const d1 = view.dTop + 2;
    const rail = env.railLat();
    const k0 = Math.floor((dist + d0) / BAND);
    const k1 = Math.ceil((dist + d1) / BAND);
    for (let k = k0; k <= k1; k++) {
      const za = k * BAND;
      const dA = Math.max(za - dist, d0);
      const dB = Math.min(za + BAND - dist + 0.3, d1);
      if (dB <= dA) continue;
      const b = env.blendAt(za + BAND * 0.5);
      const concrete = (b.w > 0.5 ? b.cur : b.prev).rail === 'concrete';
      for (let side = -1; side <= 1; side += 2) {
        const r = side * rail;
        if (concrete) {
          quad(r - 0.32, r + 0.32, dA, dB); flush(canvas, pConcrete);
          quad(r - 0.12, r + 0.16, dA, dB); flush(canvas, pConcreteTop);
        } else {
          quad(r + 0.12, r + 0.5, dA, dB); flush(canvas, pRailShadow);
          quad(r - 0.12, r + 0.12, dA, dB); flush(canvas, pRail);
        }
      }
    }
    const p0 = Math.floor((dist + d0) / 4);
    const p1 = Math.ceil((dist + d1) / 4);
    for (let i = p0; i <= p1; i++) {
      const d = i * 4 - dist;
      for (let side = -1; side <= 1; side += 2) {
        const r = side * rail;
        quad(r - 0.16, r + 0.16, d, d + 0.22);
      }
    }
    flush(canvas, pPost);
    const l0 = Math.floor((dist + d0) / 32);
    const l1 = Math.ceil((dist + d1) / 32);
    for (let i = l0; i <= l1; i++) {
      const z = i * 32;
      const b = env.blendAt(z);
      if ((b.w > 0.5 ? b.curName : null) !== 'bridge') continue;
      const d = z - dist;
      for (let side = -1; side <= 1; side += 2) {
        const r = side * rail;
        quad(r - side * 0.2, r - side * 4.6, d - 0.35, d - 0.6); flush(canvas, pPoleShadow);
        quad(r - side * 1.6, r + side * 0.1, d, d + 0.18); flush(canvas, pPole);
        quad(r - side * 1.75, r - side * 1.25, d - 0.05, d + 0.25); flush(canvas, pLamp);
      }
    }
  }

  function renderObjects(canvas: SkCanvas, dist: number) {
    const objects = env.objects;
    for (let i = objects.length - 1; i >= 0; i--) {
      const o = objects[i];
      const a = art[o.sprite];
      if (!a) continue;
      const d = o.z - dist;
      if (d < view.dBottom - 8 || d > view.dTop + 8) continue;
      const p = view.K / (view.K + d);
      const sz = o.size * view.pxPerM * p;
      const fy = squash(d);
      const x = view.W * 0.5 + o.lat * view.pxPerM * p;
      const y = view.y(d);
      canvas.save();
      canvas.translate(x, y);
      canvas.scale(1, fy);
      canvas.rotate((o.rot * 180) / Math.PI, 0, 0);
      const n = a.img.width();
      canvas.drawImageRectOptions(a.img, Skia.XYWHRect(0, 0, n, n), Skia.XYWHRect(-sz / 2, -sz / 2, sz, sz), FilterMode.Linear, MipmapMode.None, objPaint); // smoothed like the browser canvas
      canvas.restore();
    }
  }

  return { renderGround, renderShadows, renderRails, renderObjects };
}
