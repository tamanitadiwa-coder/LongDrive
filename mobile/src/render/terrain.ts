// LongDrive — roadside ground detail. A tileable procedural texture (soft
// soil blotches, fine grit and sparse light specks) is laid on the ground
// in true perspective with ONE draw call: the camera projection is a plane
// homography, so a single 3×3 shader matrix maps texture → screen. It sits
// on top of each zone's land colour, so the LongDrive palette is unchanged.
// Drawing only: it uses no game randomness and cannot affect play.
import { AlphaType, ColorType, FilterMode, MipmapMode, Skia, TileMode, type SkImage, type SkShader } from '@shopify/react-native-skia';
import type { View } from '../engine/view';

export const TEX = 512;        // texture size (pixels, square, tiles in both directions)
export const TEX_PPM = 40;     // texture pixels per metre (512 px = 12.8 m)
const TILE_M = TEX / TEX_PPM;

/** Tileable value noise (wraps at `period` cells), smooth-stepped. */
function noise(period: number, seed: number) {
  const g = new Float32Array(period * period);
  let s = seed >>> 0;
  for (let i = 0; i < g.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; g[i] = s / 4294967296; }
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = g[y0 * period + x0], b = g[y0 * period + x1], c = g[y1 * period + x0], d = g[y1 * period + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

let tex: SkImage | null = null;
/** The ground texture, generated once (about 260k pixels). */
export function terrainTexture(): SkImage | null {
  if (tex) return tex;
  const px = new Uint8Array(TEX * TEX * 4);
  const big = noise(8, 11), mid = noise(32, 23), fine = noise(128, 37);
  let s = 987654321;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < TEX; y++) {
    for (let x = 0; x < TEX; x++) {
      const u = x / TEX, v = y / TEX;
      // blotches (−1 … 1): broad patches plus mid detail; grit on top
      const n = (big(u * 8, v * 8) - 0.5) * 1.2 + (mid(u * 32, v * 32) - 0.5) * 0.7 + (fine(u * 128, v * 128) - 0.5) * 0.45;
      const o = (y * TEX + x) * 4;
      const r = rnd();
      if (r < 0.012) { px[o] = px[o + 1] = px[o + 2] = 255; px[o + 3] = 22 + Math.floor(rnd() * 30); continue; } // sparse light specks
      if (n < 0) { px[o + 3] = Math.min(255, Math.floor(-n * 120)); }                                          // darker soil
      else { px[o] = px[o + 1] = px[o + 2] = 255; px[o + 3] = Math.min(255, Math.floor(n * 46)); }              // lighter, drier ground
    }
  }
  tex = Skia.Image.MakeImage({ width: TEX, height: TEX, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul }, Skia.Data.fromBytes(px), TEX * 4);
  return tex;
}

/**
 * The texture's shader for this frame. World point (lat, d) — metres right of
 * the road centre and ahead of the car — is texture point
 * (u, v) = (lat, −(d + dist)) × TEX_PPM; the view projects it to
 *   X = (W/2·(K+d) + pxPerM·K·lat) / (K+d),  Y = (Yh·(K+d) + (Yp−Yh)·K) / (K+d).
 * Written in (u, v) that is one projective matrix.
 */
export function terrainShader(view: View, dist: number): SkShader | null {
  const img = terrainTexture();
  if (!img) return null;
  const T = TEX_PPM, K = view.K;
  const dm = ((dist % TILE_M) + TILE_M) % TILE_M; // the texture repeats: keep numbers small
  const W2 = view.W / 2;
  const m = Skia.Matrix([
    (view.pxPerM * K) / T, -W2 / T, W2 * K - W2 * dm,
    0, -view.Yh / T, view.Yp * K - view.Yh * dm,
    0, -1 / T, K - dm,
  ]);
  return img.makeShaderOptions(TileMode.Repeat, TileMode.Repeat, FilterMode.Linear, MipmapMode.Linear, m);
}
