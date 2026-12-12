// LongDrive — the driving scene drawn with Skia (road, player car, shadow,
// motion streaks, speed lines, haze and vignette). Ported from the
// browser game's g.render / drawVehicle / drawShadow / drawSpeedLines
// (js/game/game.js) with the same projection and constants.
//
// Phase 2A draws the road and the player's car. Traffic, roadside scenery
// and effects arrive with the gameplay port (Phase 2B/2C).
import { PaintStyle, Skia, StrokeCap, TileMode, type SkCanvas, type SkPaint } from '@shopify/react-native-skia';
import { CONFIG } from '../engine/config.generated';
import { createView, type View } from '../engine/view';
import { createRoad, type RoadRenderer } from './road';
import type { CarSprite } from './sprites';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const VEHICLE_META = require('../../assets/vehicles/vehicles.json') as { _: { sinElev: number } };

const LEN_EXP = 1.4;
const SIN_ELEV = VEHICLE_META._.sinElev;

export interface DriveFrame {
  dist: number;      // metres travelled (blended)
  lat: number;       // player lateral position (blended)
  tilt: number;      // player body tilt in radians (blended)
  speed: number;     // m/s
  time: number;      // seconds since the scene started
  mode: 'attract' | 'run';
  carLength: number; // player body length (m), for the streaks
}

export interface DriveScene {
  view: View;
  resize(W: number, H: number): void;
  setCar(sprite: CarSprite | null): void;
  render(canvas: SkCanvas, f: DriveFrame): void;
}

export function createDriveScene(): DriveScene {
  const view = createView(CONFIG.view);
  let road: RoadRenderer | null = null;
  let car: CarSprite | null = null;
  const ground = Skia.Paint();
  ground.setColor(Skia.Color('#07090c'));
  const haze = Skia.Paint();
  const vignette = Skia.Paint();
  const imgPaint = Skia.Paint();
  imgPaint.setAntiAlias(true);
  const shadowPaint = Skia.Paint();
  shadowPaint.setAlphaf(0.82);
  const streak = Skia.Paint();
  const lines: SkPaint = Skia.Paint();
  lines.setStyle(PaintStyle.Stroke);
  lines.setStrokeWidth(1.5);
  lines.setStrokeCap(StrokeCap.Butt);
  lines.setAntiAlias(true);
  const linePath = Skia.PathBuilder.Make();

  function resize(W: number, H: number) {
    view.resize(W, H);
    road = createRoad(view, CONFIG.view.laneWidth);
    haze.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y: 0 }, { x: 0, y: H * 0.22 },
      [Skia.Color('rgba(8,9,10,0.55)'), Skia.Color('rgba(8,9,10,0)')], null, TileMode.Clamp));
    vignette.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y: H * 0.84 }, { x: 0, y: H },
      [Skia.Color('rgba(0,0,0,0)'), Skia.Color('rgba(0,0,0,0.42)')], null, TileMode.Clamp));
    streak.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y: 0 }, { x: 0, y: 1 },
      [Skia.Color('rgba(255,255,255,0.55)'), Skia.Color('rgba(255,255,255,0)')], null, TileMode.Clamp));
  }

  /** drawVehicle(): sprite anchored at its ground centre, scaled by the perspective at depth d. */
  function drawSprite(canvas: SkCanvas, img: CarSprite['image'], wM: number, hM: number, axM: number, ayM: number,
    lat: number, d: number, tilt: number, paint: SkPaint) {
    const K = view.K;
    const p = K / (K + d);
    const x = view.W * 0.5 + lat * view.pxPerM * p;
    const yc = view.y(d);
    const sx = view.pxPerM * p;
    const sy = ((view.Yp - view.Yh) / K / SIN_ELEV) * Math.pow(p, LEN_EXP);
    const w = wM * sx, h = hM * sy, ox = axM * sx, oy = ayM * sy;
    const src = Skia.XYWHRect(0, 0, img.width(), img.height());
    if (tilt) {
      canvas.save();
      canvas.translate(x, yc);
      canvas.rotate((tilt * 180) / Math.PI, 0, 0);
      canvas.drawImageRect(img, src, Skia.XYWHRect(-ox, -oy, w, h), paint);
      canvas.restore();
    } else {
      canvas.drawImageRect(img, src, Skia.XYWHRect(x - ox, yc - oy, w, h), paint);
    }
  }

  function drawSpeedLines(canvas: SkCanvas, f: DriveFrame) {
    if (f.mode !== 'run') return;
    const k = (f.speed - 38) / (CONFIG.player.maxSpeed - 38);
    if (k <= 0) return;
    const SEG = 9;
    const z0 = Math.floor((f.dist + view.dBottom) / SEG);
    const z1 = Math.ceil((f.dist + view.dTop * 0.7) / SEG);
    lines.setColor(Skia.Color(`rgba(255,255,255,${Math.min(1, k) * 0.3})`));
    for (let i = z0; i <= z1; i++) {
      for (let s = -1; s <= 1; s += 2) {
        const h = ((i * 73 + (s + 1) * 37) % 101) / 101; // same (sign-keeping) maths as the browser game
        if (h > 0.55) continue;
        const lat = s * (view.roadHalf + 0.9 + h * 6.5);
        const za = i * SEG + h * 4 - f.dist;
        const zb = za + 4 + h * 5;
        linePath.moveTo(view.x(lat, za), view.y(za));
        linePath.lineTo(view.x(lat, zb), view.y(zb));
      }
    }
    canvas.drawPath(linePath.detach(), lines);
  }

  function drawPlayer(canvas: SkCanvas, f: DriveFrame) {
    if (!car) return;
    const m = car.meta;
    // motion streaks behind the car (length grows with speed)
    const norm = (f.speed - CONFIG.player.attractSpeed) / (CONFIG.player.maxSpeed - CONFIG.player.attractSpeed);
    const len = view.H * (0.05 + 0.11 * Math.max(0, norm));
    const yRear = view.y(-f.carLength / 2 + 0.2);
    for (let i = -2; i <= 2; i++) {
      const jitter = Math.sin(f.time * 37 + i * 1.7) * 0.06;
      const x = view.x(f.lat + i * 0.34 + jitter, -f.carLength / 2);
      const h = len * (0.7 + 0.3 * Math.abs(Math.sin(i * 2.1)));
      canvas.save();
      canvas.translate(x - 0.8, yRear);
      canvas.scale(1.6, h);
      streak.setAlphaf(0.32);
      canvas.drawRect(Skia.XYWHRect(0, 0, 1, 1), streak);
      canvas.restore();
    }
    drawSprite(canvas, car.image, m.w / m.ppm, m.h / m.ppm, m.ax / m.ppm, m.ay / m.ppm, f.lat, 0, f.tilt, imgPaint);
  }

  function render(canvas: SkCanvas, f: DriveFrame) {
    if (!road) return;
    canvas.drawRect(Skia.XYWHRect(0, 0, view.W, view.H), ground);
    road.render(canvas, f.dist);
    if (car) {
      const s = car.meta.shadow;
      drawSprite(canvas, car.shadow, s.w / s.ppm, s.h / s.ppm, s.ax / s.ppm, s.ay / s.ppm, f.lat, 0, 0, shadowPaint);
    }
    drawPlayer(canvas, f);
    drawSpeedLines(canvas, f);
    canvas.drawRect(Skia.XYWHRect(0, 0, view.W, view.H * 0.22), haze);
    canvas.drawRect(Skia.XYWHRect(0, view.H * 0.84, view.W, view.H * 0.16), vignette);
  }

  return { view, resize, setCar: (s) => { car = s; }, render };
}
