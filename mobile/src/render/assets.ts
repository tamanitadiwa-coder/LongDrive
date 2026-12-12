// LongDrive — prepares every sprite the game draws, once: traffic in all
// its paints, the player's car in its paint with its Ghost aura, and the
// roadside art. Same recipes and resolutions as js/game/assets.js.
import { BlendMode, FilterMode, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';
import { PAINT } from '../engine/config.generated';
import { trafficColors } from '../engine/game';
import { paintPanel } from './paint';
import { loadImage, VEHICLE_META, VEHICLE_SHADOWS, VEHICLE_SHEETS, type VehicleMeta, type VehicleType } from './sprites';
import { prepareScenery, type SceneryArt } from './environment';

export interface SpriteRec {
  wM: number; hM: number; axM: number; ayM: number;
  sprites: Record<string, SkImage>;
  shadow: { img: SkImage; wM: number; hM: number; axM: number; ayM: number };
}
export interface PlayerRec extends SpriteRec {
  current: SkImage;
  glow: { img: SkImage; wM: number; hM: number; axM: number; ayM: number };
}
export interface GameArt {
  traffic: Record<string, SpriteRec>;
  scenery: Record<string, SceneryArt>;
  res: number;
}

const recOf = (m: VehicleMeta, shadow: SkImage): Omit<SpriteRec, 'sprites'> => ({
  wM: m.w / m.ppm, hM: m.h / m.ppm, axM: m.ax / m.ppm, ayM: m.ay / m.ppm,
  shadow: { img: shadow, wM: m.shadow.w / m.shadow.ppm, hM: m.shadow.h / m.shadow.ppm, axM: m.shadow.ax / m.shadow.ppm, ayM: m.shadow.ay / m.shadow.ppm },
});

/** Ghost aura: the car's own silhouette drawn small, filled ice blue (it blurs when scaled up). */
function makeAura(rec: Omit<SpriteRec, 'sprites'>, sprite: SkImage, color: string, padM: number) {
  const ppm = 6;
  const W = Math.max(2, Math.round((rec.wM + padM * 2) * ppm)), H = Math.max(2, Math.round((rec.hM + padM * 2) * ppm));
  const s = Skia.Surface.Make(W, H)!;
  const c = s.getCanvas();
  c.drawImageRectOptions(sprite, Skia.XYWHRect(0, 0, sprite.width(), sprite.height()), Skia.XYWHRect(padM * ppm, padM * ppm, rec.wM * ppm, rec.hM * ppm), FilterMode.Linear, MipmapMode.Linear, null);
  const fill = Skia.Paint();
  fill.setColor(Skia.Color(color));
  fill.setBlendMode(BlendMode.SrcIn);
  c.drawRect(Skia.XYWHRect(0, 0, W, H), fill);
  s.flush();
  return { img: s.makeImageSnapshot(), wM: rec.wM + padM * 2, hM: rec.hM + padM * 2, axM: rec.axM + padM, ayM: rec.ayM + padM };
}

let artCache: { res: number; art: Promise<GameArt> } | null = null;
/** Traffic and scenery, built once per resolution. */
export function gameArt(res: number): Promise<GameArt> {
  if (artCache && artCache.res === res) return artCache.art;
  const art = (async () => {
    const colors = trafficColors();
    const traffic: Record<string, SpriteRec> = {};
    for (const type of Object.keys(colors).filter((t) => t !== 'player') as VehicleType[]) {
      const m = VEHICLE_META[type];
      const [sheet, shadow] = await Promise.all([loadImage(VEHICLE_SHEETS[type]), loadImage(VEHICLE_SHADOWS[type])]);
      const base = recOf(m, shadow);
      const sprites: Record<string, SkImage> = {};
      for (const col of colors[type]) {
        const img = paintPanel(sheet, m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], (PAINT as Record<string, string>)[col], base.wM * res, base.hM * res);
        if (img) sprites[col] = img;
      }
      traffic[type] = { ...base, sprites };
    }
    return { traffic, scenery: prepareScenery(), res };
  })();
  artCache = { res, art };
  art.catch(() => { artCache = null; });
  return art;
}

/** The player's car (any garage sprite) in one paint, with its Ghost aura. */
export async function playerArt(type: VehicleType, hex: string, res: number): Promise<PlayerRec> {
  const m = VEHICLE_META[type];
  const [sheet, shadow] = await Promise.all([loadImage(VEHICLE_SHEETS[type]), loadImage(VEHICLE_SHADOWS[type])]);
  const base = recOf(m, shadow);
  const current = paintPanel(sheet, m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], hex, base.wM * res, base.hM * res);
  if (!current) throw new Error('Could not paint the car');
  return { ...base, sprites: { current }, current, glow: makeAura(base, current, '#6fe3ff', 0.9) };
}
