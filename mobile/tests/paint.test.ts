// The car paint pipeline and the road, drawn by the real Skia renderer
// (CanvasKit) with the real artwork — not mocks.
import fs from 'fs';
import path from 'path';
import { Skia, type SkImage } from '@shopify/react-native-skia';
import { paintPanel } from '../src/render/paint';
import { createDriveScene } from '../src/render/scene';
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

describe('road scene', () => {
  test('draws asphalt, white lane dashes and the lime edge lines where the projection says', () => {
    const W = 390, H = 844;
    const scene = createDriveScene();
    scene.resize(W, H);
    const m = meta.player;
    const res = Math.min(100, scene.view.pxPerM * 3 * 1.15);
    const car = paintPanel(load('vehicles/player.webp'), m.w, m.h, [0, 0], [m.w, 0], [m.w * 2, 0], GARAGE.paints.white.hex, (m.w / m.ppm) * res, (m.h / m.ppm) * res)!;
    scene.setCar({ image: car, shadow: load('vehicles/player-shadow.webp'), meta: m });
    const surface = Skia.Surface.Make(W, H)!;
    scene.render(surface.getCanvas(), { dist: 123.4, lat: 0, tilt: 0, speed: 40, time: 3, mode: 'run', carLength: 4.56 });
    surface.flush();
    const img = surface.makeImageSnapshot();
    save(img, 'road.png');
    const v = scene.view;
    // left lime edge line at the player's depth
    const [r, g, b] = px(img, v.x(-v.roadHalf, 0), v.Yp);
    expect(g).toBeGreaterThan(120);
    expect(g).toBeGreaterThan(b + 60);
    expect(r).toBeLessThan(g);
    // asphalt is a dark neutral grey
    const [ar, ag, ab] = px(img, v.x(3.6, 0), v.Yp + 40); // right lane (the car is in the middle)
    expect(Math.abs(ar - ab)).toBeLessThan(12);
    expect(ag).toBeGreaterThan(25);
    expect(ag).toBeLessThan(90);
    // somewhere along the lane boundary a bright dash is visible
    let bright = 0;
    for (let y = v.Yp - 300; y < H; y += 2) { const [dr, dg, db] = px(img, v.x(-1.8, v.dAt(y)), y); if (dr > 180 && dg > 180 && db > 180) bright++; }
    expect(bright).toBeGreaterThan(10);
    // the white car sits centred on the middle lane at the player's depth
    const [cr, cg, cb, ca] = px(img, W / 2 - 16, v.Yp - 20); // beside the centre stripes
    expect(ca).toBe(255);
    expect(cr + cg + cb).toBeGreaterThan(400);
  });
});
