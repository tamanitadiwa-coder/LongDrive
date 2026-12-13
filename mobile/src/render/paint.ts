// LongDrive — paints one car sprite (base → paint × light through the mask →
// clipped to the car's edges → clear coat), exactly like the browser game's
// tintSprite() and garage prepare(). Pure Skia, so it is unit-tested with
// the real Skia renderer (CanvasKit) in tests/paint.test.ts.
import { BlendMode, FilterMode, MipmapMode, Skia, TileMode, type SkImage } from '@shopify/react-native-skia';

/**
 * One paint colour of one panel set. `base`, `coat` and `mask` are the
 * top-left corners of the three panels inside `sheet`; w × h is the panel
 * size; the result is drawn at outW × outH. `shade` darkens it (locked cars).
 */
export function paintPanel(
  sheet: SkImage,
  w: number, h: number,
  base: [number, number], coat: [number, number], mask: [number, number],
  hex: string, outW: number, outH: number, shade = 0,
): SkImage | null {
  const W = Math.max(8, Math.round(outW)), H = Math.max(8, Math.round(outH));
  const surface = Skia.Surface.Make(W, H);
  if (!surface) return null;
  const c = surface.getCanvas();
  const dst = Skia.XYWHRect(0, 0, W, H);
  const src = (p: [number, number]) => Skia.XYWHRect(p[0], p[1], w, h);
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  c.drawImageRectOptions(sheet, src(base), dst, FilterMode.Linear, MipmapMode.Linear, paint);                         // base
  const tint = Skia.Paint();
  tint.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color(hex), BlendMode.SrcIn));
  tint.setBlendMode(BlendMode.Multiply);                                  // paint × light
  c.drawImageRectOptions(sheet, src(mask), dst, FilterMode.Linear, MipmapMode.Linear, tint);
  const clip = Skia.Paint();
  clip.setBlendMode(BlendMode.DstIn);                                     // keep the car's own edges
  c.drawImageRectOptions(sheet, src(base), dst, FilterMode.Linear, MipmapMode.Linear, clip);
  c.drawImageRectOptions(sheet, src(coat), dst, FilterMode.Linear, MipmapMode.Linear, paint);                         // clear coat + glow
  if (shade > 0) {
    const dark = Skia.Paint();
    dark.setColor(Skia.Color(`rgba(2,4,10,${shade})`));
    dark.setBlendMode(BlendMode.SrcATop);
    c.drawRect(dst, dark);
  }
  surface.flush();
  return surface.makeImageSnapshot();
}

/**
 * Ghost aura: the car's silhouette filled ice blue and blurred into a soft
 * glow around the body (drawn additively over the car while Ghost is on).
 */
export function makeAura(rec: { wM: number; hM: number; axM: number; ayM: number }, sprite: SkImage, color: string, padM: number) {
  const ppm = 14;
  const W = Math.max(2, Math.round((rec.wM + padM * 2) * ppm)), H = Math.max(2, Math.round((rec.hM + padM * 2) * ppm));
  const shape = Skia.Surface.Make(W, H)!;
  const c = shape.getCanvas();
  c.drawImageRectOptions(sprite, Skia.XYWHRect(0, 0, sprite.width(), sprite.height()), Skia.XYWHRect(padM * ppm, padM * ppm, rec.wM * ppm, rec.hM * ppm), FilterMode.Linear, MipmapMode.Linear, null);
  const fill = Skia.Paint();
  fill.setColor(Skia.Color(color));
  fill.setBlendMode(BlendMode.SrcIn);
  c.drawRect(Skia.XYWHRect(0, 0, W, H), fill);
  shape.flush();
  const out = Skia.Surface.Make(W, H)!;
  const blur = Skia.Paint();
  blur.setImageFilter(Skia.ImageFilter.MakeBlur(ppm * 0.28, ppm * 0.28, TileMode.Decal, null));
  out.getCanvas().drawImage(shape.makeImageSnapshot(), 0, 0, blur);
  out.flush();
  return { img: out.makeImageSnapshot(), wM: rec.wM + padM * 2, hM: rec.hM + padM * 2, axM: rec.axM + padM, ayM: rec.ayM + padM };
}
