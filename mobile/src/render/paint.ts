// LongDrive — paints one car sprite (base → paint × light through the mask →
// clipped to the car's edges → clear coat), exactly like the browser game's
// tintSprite() and garage prepare(). Pure Skia, so it is unit-tested with
// the real Skia renderer (CanvasKit) in tests/paint.test.ts.
import { BlendMode, FilterMode, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';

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

