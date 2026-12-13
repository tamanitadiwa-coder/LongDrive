// LongDrive — car artwork for Skia.
//
// The same pre-rendered 3D sprites as the browser game (assets/vehicles,
// assets/garage). Each sheet holds three panels: lit base (paint stored as
// grey light), clear-coat/glow, and the paint mask. A paint colour is made
// once, exactly like js/game/assets.js → tintSprite():
//   base → (mask filled with the paint) multiplied in → clipped to the
//   car's own edges → clear coat on top.
import { Asset } from 'expo-asset';
import { Skia, type SkImage } from '@shopify/react-native-skia';
import { paintPanel } from './paint';

/* eslint-disable @typescript-eslint/no-require-imports */
export const VEHICLE_SHEETS = {
  player: require('../../assets/vehicles/player.webp'),
  veloce: require('../../assets/vehicles/veloce.webp'),
  furia: require('../../assets/vehicles/furia.webp'),
  atlas: require('../../assets/vehicles/atlas.webp'),
  kestrel: require('../../assets/vehicles/kestrel.webp'),
  coupe: require('../../assets/vehicles/coupe.webp'),
  sedan: require('../../assets/vehicles/sedan.webp'),
  hatch: require('../../assets/vehicles/hatch.webp'),
  suv: require('../../assets/vehicles/suv.webp'),
  van: require('../../assets/vehicles/van.webp'),
  truck: require('../../assets/vehicles/truck.webp'),
} as const;
export const VEHICLE_SHADOWS = {
  player: require('../../assets/vehicles/player-shadow.webp'),
  veloce: require('../../assets/vehicles/veloce-shadow.webp'),
  furia: require('../../assets/vehicles/furia-shadow.webp'),
  atlas: require('../../assets/vehicles/atlas-shadow.webp'),
  kestrel: require('../../assets/vehicles/kestrel-shadow.webp'),
  coupe: require('../../assets/vehicles/coupe-shadow.webp'),
  sedan: require('../../assets/vehicles/sedan-shadow.webp'),
  hatch: require('../../assets/vehicles/hatch-shadow.webp'),
  suv: require('../../assets/vehicles/suv-shadow.webp'),
  van: require('../../assets/vehicles/van-shadow.webp'),
  truck: require('../../assets/vehicles/truck-shadow.webp'),
} as const;
export const GARAGE_SHEETS = {
  coupe: require('../../assets/garage/coupe.webp'),
  veloce: require('../../assets/garage/veloce.webp'),
  furia: require('../../assets/garage/furia.webp'),
  atlas: require('../../assets/garage/atlas.webp'),
  kestrel: require('../../assets/garage/kestrel.webp'),
} as const;
export const VEHICLE_META = require('../../assets/vehicles/vehicles.json') as Record<string, VehicleMeta> & { _: { sinElev: number } };
export const GARAGE_META = require('../../assets/garage/garage.json') as Record<string, TurntableMeta>;
/* eslint-enable @typescript-eslint/no-require-imports */

export type VehicleType = keyof typeof VEHICLE_SHEETS;
export interface VehicleMeta {
  ppm: number; w: number; h: number; ax: number; ay: number;
  shadow: { ppm: number; w: number; h: number; ax: number; ay: number };
}
export interface TurntableMeta {
  frames: number; cols: number; rows: number; fw: number; fh: number; ppm: number; ax: number; ay: number;
}

async function decode(mod: number): Promise<SkImage> {
  const asset = Asset.fromModule(mod);
  await asset.downloadAsync();
  const data = await Skia.Data.fromURI(asset.localUri ?? asset.uri);
  const img = Skia.Image.MakeImageFromEncoded(data);
  if (!img) throw new Error('Could not decode ' + asset.name);
  return img;
}

const decoded = new Map<number, Promise<SkImage>>();
/** Decodes a bundled image (require id) into a Skia image, once (small sheets, reused all game). */
export function loadImage(mod: number): Promise<SkImage> {
  let p = decoded.get(mod);
  if (!p) {
    p = decode(mod);
    p.catch(() => decoded.delete(mod));
    decoded.set(mod, p);
  }
  return p;
}

export interface CarSprite {
  image: SkImage;
  shadow: SkImage;
  meta: VehicleMeta;
}

/** A driving sprite (top-down, 3 panels side by side) in one paint, at `res` pixels per metre. */
export async function carSprite(type: VehicleType, hex: string, res: number): Promise<CarSprite> {
  const m = VEHICLE_META[type];
  const [sheet, shadow] = await Promise.all([loadImage(VEHICLE_SHEETS[type]), loadImage(VEHICLE_SHADOWS[type])]);
  const image = paintPanel(sheet, m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], hex, (m.w / m.ppm) * res, (m.h / m.ppm) * res);
  if (!image) throw new Error('Could not paint ' + type);
  return { image, shadow, meta: m };
}

export interface Turntable { frames: SkImage[]; meta: TurntableMeta }
// The showroom sheets are large (24 views × 3 layers at 120 px per metre, about
// 50 MB once decoded), so a sheet is decoded, painted and released at once;
// only the painted views of the last few looks are kept.
const painted = new Map<string, Promise<Turntable>>();
const KEEP = 3;

/** The garage turntable for one car: every view in one paint (panels stacked vertically). */
export function turntable(id: keyof typeof GARAGE_SHEETS, hex: string, locked: boolean): Promise<Turntable> {
  const key = `${id}|${hex}|${locked ? 1 : 0}`;
  const hit = painted.get(key);
  if (hit) {
    painted.delete(key);
    painted.set(key, hit); // most recently used last
    return hit;
  }
  const job = (async () => {
    const g = GARAGE_META[id];
    const sheet = await decode(GARAGE_SHEETS[id]);
    const L = g.fh * g.rows;
    const frames: SkImage[] = [];
    for (let k = 0; k < g.frames; k++) {
      const sx = (k % g.cols) * g.fw, sy = Math.floor(k / g.cols) * g.fh;
      const f = paintPanel(sheet, g.fw, g.fh, [sx, sy], [sx, sy + L], [sx, sy + 2 * L], hex, g.fw, g.fh, locked ? 0.72 : 0);
      if (f) frames.push(f);
    }
    sheet.dispose?.();
    return { frames, meta: g };
  })();
  job.catch(() => painted.delete(key));
  painted.set(key, job);
  while (painted.size > KEEP) painted.delete(painted.keys().next().value as string);
  return job;
}
