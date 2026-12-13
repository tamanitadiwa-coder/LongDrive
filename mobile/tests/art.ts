// Test helper: builds the sprites the app builds (traffic in its paints,
// scenery, the player's car) from the real files, without the app's asset
// loader (which needs a phone). Scenery PNGs come from LONGDRIVE_SCENERY_PNG
// when set (Skia's SVG reader needs a browser DOM under CanvasKit).
import fs from 'fs';
import path from 'path';
import { Skia, type SkImage } from '@shopify/react-native-skia';
import { makeAura, paintPanel } from '../src/render/paint';
import { GARAGE } from '../src/engine/config.generated';

const asset = (p: string) => path.join(__dirname, '..', 'assets', p);
export const load = (p: string): SkImage => {
  const img = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(new Uint8Array(fs.readFileSync(asset(p)))));
  if (!img) throw new Error('decode ' + p);
  return img;
};
const meta = JSON.parse(fs.readFileSync(asset('vehicles/vehicles.json'), 'utf8'));

  // Builds the same sprites the app builds (traffic in its paints, scenery,
  // the player's car) from the real files, without the app's asset loader.
export function artFor(res: number) {
    const { trafficColors } = require('../src/engine/game');
    const { PAINT } = require('../src/engine/config.generated');
    // Skia's SVG reader needs the browser's DOMParser under CanvasKit, so the
    // test rasterises the roadside SVGs with cairosvg-made PNGs when present.
    const scenery: Record<string, { img: SkImage; shadow: SkImage }> = {};
    const dir = process.env.LONGDRIVE_SCENERY_PNG;
    if (dir) for (const f of fs.readdirSync(dir).filter((f: string) => f.endsWith('.png') && !f.endsWith('-shadow.png'))) {
      const name = f.slice(0, -4);
      const read = (n: string) => Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(new Uint8Array(fs.readFileSync(path.join(dir, n)))))!;
      scenery[name] = { img: read(f), shadow: read(name + '-shadow.png') }; // made by tools/raster-scenery-for-tests.py
    }
    const colors = trafficColors();
    const traffic: Record<string, unknown> = {};
    for (const type of Object.keys(colors).filter((t) => t !== 'player')) {
      const m = meta[type];
      const sheet = load(`vehicles/${type}.webp`);
      const sprites: Record<string, SkImage> = {};
      for (const col of colors[type]) sprites[col] = paintPanel(sheet, m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], PAINT[col], (m.w / m.ppm) * res, (m.h / m.ppm) * res)!;
      traffic[type] = { wM: m.w / m.ppm, hM: m.h / m.ppm, axM: m.ax / m.ppm, ayM: m.ay / m.ppm, sprites,
        shadow: { img: load(`vehicles/${type}-shadow.webp`), wM: m.shadow.w / m.shadow.ppm, hM: m.shadow.h / m.shadow.ppm, axM: m.shadow.ax / m.shadow.ppm, ayM: m.shadow.ay / m.shadow.ppm } };
    }
    return { traffic, scenery, res };
  }
export function playerFor(res: number) {
    const m = meta.player;
    const rec = { wM: m.w / m.ppm, hM: m.h / m.ppm, axM: m.ax / m.ppm, ayM: m.ay / m.ppm,
      shadow: { img: load('vehicles/player-shadow.webp'), wM: m.shadow.w / m.shadow.ppm, hM: m.shadow.h / m.shadow.ppm, axM: m.shadow.ax / m.shadow.ppm, ayM: m.shadow.ay / m.shadow.ppm } };
    const current = paintPanel(load('vehicles/player.webp'), m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], GARAGE.paints.white.hex, rec.wM * res, rec.hM * res)!;
    return { ...rec, sprites: { current }, current, glow: makeAura(rec, current, '#6fe3ff', 0.9) };
  }
