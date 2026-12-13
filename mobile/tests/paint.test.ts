// The car paint pipeline and the road, drawn by the real Skia renderer
// (CanvasKit) with the real artwork — not mocks.
import fs from 'fs';
import path from 'path';
import { Skia, type SkImage } from '@shopify/react-native-skia';
import { paintPanel } from '../src/render/paint';
import { GARAGE } from '../src/engine/config.generated';

const asset = (p: string) => path.join(__dirname, '..', 'assets', p);
const load = (p: string): SkImage => {
  const img = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(new Uint8Array(fs.readFileSync(asset(p)))));
  if (!img) throw new Error('decode ' + p);
  return img;
};
const OUT = process.env.LONGDRIVE_RENDER_OUT; // set to write PNGs for a visual check
const save = (img: SkImage, name: string) => { if (OUT) fs.writeFileSync(path.join(OUT, name), Buffer.from(img.encodeToBase64(), 'base64')); };
const px = (img: SkImage, x: number, y: number) => {
  const d = img.readPixels(Math.round(x), Math.round(y), { width: 1, height: 1, colorType: 4 /* RGBA_8888 */, alphaType: 3 /* Unpremul */ }) as Uint8Array;
  return [d[0], d[1], d[2], d[3]];
};

const meta = JSON.parse(fs.readFileSync(asset('vehicles/vehicles.json'), 'utf8'));

describe('car paint', () => {
  test('Racing Red paints the body red and keeps the transparent surround', () => {
    const m = meta.veloce;
    const sheet = load('vehicles/veloce.webp');
    const img = paintPanel(sheet, m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], GARAGE.paints.red.hex, m.w, m.h)!;
    expect(img.width()).toBe(m.w);
    save(img, 'veloce-red.png');
    // somewhere on the body is clearly red; the corner stays transparent
    let red = 0;
    for (let y = m.h * 0.2; y < m.h * 0.8; y += 6) for (let x = m.w * 0.3; x < m.w * 0.7; x += 6) {
      const [r, g, b, a] = px(img, x, y);
      if (a > 200 && r > 90 && r > g * 2 && r > b * 2) red++;
    }
    expect(red).toBeGreaterThan(20);
    expect(px(img, 1, 1)[3]).toBe(0);
  });

  test('Ice Blue and Neon Lime give different bodies from the same sheet', () => {
    const m = meta.player;
    const sheet = load('vehicles/player.webp');
    const a = paintPanel(sheet, m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], GARAGE.paints.glacier.hex, m.w, m.h)!;
    const b = paintPanel(sheet, m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], GARAGE.paints.volt.hex, m.w, m.h)!;
    save(a, 'arrow-ice.png'); save(b, 'arrow-lime.png');
    // on the bonnet, beside the centre stripes
    const [ar, , ab] = px(a, m.ax - 55, m.ay - 110);
    const [br, bg, bb] = px(b, m.ax - 55, m.ay - 110);
    expect(ab).toBeGreaterThan(ar);  // ice: blue over red
    expect(bg).toBeGreaterThan(bb);  // lime: green over blue
    expect(br).toBeGreaterThan(bb);
  });

  test('a locked garage view is darkened', () => {
    const g = JSON.parse(fs.readFileSync(asset('garage/garage.json'), 'utf8')).furia;
    const sheet = load('garage/furia.webp');
    const L = g.fh * g.rows;
    const lit = paintPanel(sheet, g.fw, g.fh, [0, 0], [0, L], [0, 2 * L], GARAGE.paints.violet.hex, g.fw, g.fh, 0)!;
    const dark = paintPanel(sheet, g.fw, g.fh, [0, 0], [0, L], [0, 2 * L], GARAGE.paints.violet.hex, g.fw, g.fh, 0.72)!;
    save(lit, 'furia-garage.png'); save(dark, 'furia-garage-locked.png');
    const sum = (img: SkImage) => { let s = 0; for (let y = 20; y < g.fh - 20; y += 8) for (let x = 40; x < g.fw - 40; x += 8) { const [r, gg, b] = px(img, x, y); s += r + gg + b; } return s; };
    expect(sum(dark)).toBeLessThan(sum(lit) * 0.5);
  });
});

import { artFor, playerFor } from './art';

describe('game scene', () => {
  const frame = (setup: (g: ReturnType<typeof import('../src/engine/game').createGame>) => void, name: string) => {
    const { createGame } = require('../src/engine/game');
    const { createGameScene } = require('../src/render/scene');
    const W = 390, H = 844;
    const g = createGame();
    const scene = createGameScene(g);
    scene.resize(W, H);
    const res = Math.round(Math.min(100, ((0.3 * W) / 3.6) * 3 * 1.15));
    scene.setArt(artFor(res));
    scene.setPlayer(playerFor(res));
    g.attract(7);
    setup(g);
    const surface = Skia.Surface.Make(W, H)!;
    scene.render(surface.getCanvas(), 1);
    surface.flush();
    const img = surface.makeImageSnapshot();
    save(img, name);
    return { img, g, v: g.view };
  };

  test('menu (attract): road, roadside world and the car, no traffic', () => {
    const { img, g, v } = frame((g) => { for (let i = 0; i < 120; i++) g.update(1 / 60, null); }, 'menu.png');
    expect(g.traffic.cars.length).toBe(0);
    const [r, gg, b] = px(img, v.x(-v.roadHalf, 0), v.Yp);          // lime edge line
    expect(gg).toBeGreaterThan(110); expect(gg).toBeGreaterThan(b + 50); expect(r).toBeLessThan(gg);
    const [cr, cg, cb, ca] = px(img, W2(v) - 16, v.Yp - 20);        // white car beside the stripes
    expect(ca).toBe(255); expect(cr + cg + cb).toBeGreaterThan(400);
    const [lr, lg, lb] = px(img, 6, v.Yp);                           // roadside land is not black
    expect(lr + lg + lb).toBeGreaterThan(60);
  });

  test('mid-run: traffic is drawn where the simulation puts it', () => {
    const { img, g, v } = frame((g) => {
      g.startRun(4242, 'test');
      let n = 0;
      while (n++ < 60 * 20 && g.mode === 'run') {
        g.update(1 / 60, null);
        if (g.traffic.cars.some((c) => { const d = c.z - g.dist; return d > 12 && d < 40 && c.lane !== g.player.lane; })) break;
      }
    }, 'run.png');
    expect(g.mode).toBe('run');
    const car = g.traffic.cars.find((c) => { const d = c.z - g.dist; return d > 12 && d < 40 && c.lane !== g.player.lane; })!;
    expect(car).toBeTruthy();
    // the car's centre on screen is not asphalt grey: something (the car) is drawn there
    const d = car.z - g.dist;
    const [r, gg, b, a] = px(img, v.x(car.lat, d), v.y(d) - 3);
    expect(a).toBe(255);
    const greyish = Math.abs(r - gg) < 8 && Math.abs(gg - b) < 8 && r > 35 && r < 80;
    expect(greyish).toBe(false);
  });
});
const W2 = (v: { W: number }) => v.W / 2;
