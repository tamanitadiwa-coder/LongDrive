// LongDrive — the game drawn with Skia, one frame at a time. Port of the
// browser game's g.render (js/game/game.js): roadside world, road, every
// vehicle's ground shadow first, vehicles far → near with the player at its
// depth, speed lines, haze and vignette, then the crash flash, the lime
// near-miss glow and the Ice-blue Ghost glow. Same projection and constants.
import { BlurStyle, FilterMode, MipmapMode, BlendMode, PaintStyle, Skia, StrokeCap, TileMode, type SkCanvas, type SkImage, type SkPaint } from '@shopify/react-native-skia';
import { CONFIG } from '../engine/config.generated';
import type { Game } from '../engine/game';
import type { Car } from '../engine/traffic';
import { createRoad, type RoadRenderer } from './road';
import { createEnvironmentRenderer, type EnvironmentRenderer } from './environment';
import type { GameArt, PlayerRec } from './assets';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const VEHICLE_META = require('../../assets/vehicles/vehicles.json') as { _: { sinElev: number } };

const LEN_EXP = 1.4;
const SIN_ELEV = VEHICLE_META._.sinElev;
const byZDesc = (a: Car, b: Car) => b.z - a.z;

interface Placed { img: SkImage; wM: number; hM: number; axM: number; ayM: number }

export interface GameScene {
  resize(W: number, H: number): void;
  setArt(art: GameArt | null): void;
  setPlayer(rec: PlayerRec | null): void;
  render(canvas: SkCanvas, alpha: number): void;
}

export function createGameScene(g: Game): GameScene {
  const view = g.view;
  const pcfg = CONFIG.player;
  const ghcfg = CONFIG.ghost;
  let road: RoadRenderer | null = null;
  let envR: EnvironmentRenderer | null = null;
  let art: GameArt | null = null;
  let me: PlayerRec | null = null;

  const ground = Skia.Paint(); ground.setColor(Skia.Color('#07090c'));
  const haze = Skia.Paint(), vignette = Skia.Paint(), iceEdge = Skia.Paint(), limeL = Skia.Paint(), limeR = Skia.Paint();
  const img = Skia.Paint(); img.setAntiAlias(true);
  const streak = Skia.Paint();
  const lines = Skia.Paint(); lines.setStyle(PaintStyle.Stroke); lines.setStrokeWidth(1.5); lines.setStrokeCap(StrokeCap.Butt); lines.setAntiAlias(true);
  const ring = Skia.Paint(); ring.setStyle(PaintStyle.Stroke); ring.setAntiAlias(true);
  ring.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 2.2, true)); // a soft ring of light, not a drawn outline
  const fill = Skia.Paint(); fill.setAntiAlias(true);
  const linePath = Skia.PathBuilder.Make();

  function resize(W: number, H: number) {
    view.resize(W, H);
    road = createRoad(view, CONFIG.view.laneWidth);
    if (art) envR = createEnvironmentRenderer(view, g.env, art.scenery);
    const lin = (p: SkPaint, x0: number, y0: number, x1: number, y1: number, c: string[]) =>
      p.setShader(Skia.Shader.MakeLinearGradient({ x: x0, y: y0 }, { x: x1, y: y1 }, c.map((s) => Skia.Color(s)), null, TileMode.Clamp));
    lin(haze, 0, 0, 0, H * 0.22, ['rgba(8,9,10,0.55)', 'rgba(8,9,10,0)']);
    lin(vignette, 0, H * 0.84, 0, H, ['rgba(0,0,0,0)', 'rgba(0,0,0,0.42)']);
    lin(limeL, 0, 0, W * 0.12, 0, ['rgba(198,255,0,1)', 'rgba(198,255,0,0)']);
    lin(limeR, W, 0, W * 0.88, 0, ['rgba(198,255,0,1)', 'rgba(198,255,0,0)']);
    lin(streak, 0, 0, 0, 1, ['rgba(255,255,255,0.55)', 'rgba(255,255,255,0)']);
    // the browser's two-circle radial gradient (inner radius → outer radius)
    iceEdge.setShader(Skia.Shader.MakeTwoPointConicalGradient(
      { x: W / 2, y: H * 0.62 }, Math.min(W, H) * 0.32, { x: W / 2, y: H * 0.62 }, Math.max(W, H) * 0.75,
      [Skia.Color('rgba(111,227,255,0)'), Skia.Color('rgba(111,227,255,1)')], null, TileMode.Clamp));
  }

  function drawVehicle(canvas: SkCanvas, rec: Placed, lat: number, d: number, tilt: number, paint: SkPaint) {
    const K = view.K;
    const p = K / (K + d);
    const x = view.W * 0.5 + lat * view.pxPerM * p;
    const yc = view.y(d);
    const sx = view.pxPerM * p;
    const sy = ((view.Yp - view.Yh) / K / SIN_ELEV) * Math.pow(p, LEN_EXP);
    const w = rec.wM * sx, h = rec.hM * sy, ox = rec.axM * sx, oy = rec.ayM * sy;
    const src = Skia.XYWHRect(0, 0, rec.img.width(), rec.img.height());
    if (tilt) {
      canvas.save();
      canvas.translate(x, yc);
      canvas.rotate((tilt * 180) / Math.PI, 0, 0);
      canvas.drawImageRectOptions(rec.img, src, Skia.XYWHRect(-ox, -oy, w, h), FilterMode.Linear, MipmapMode.None, paint); // smoothed like the browser canvas
      canvas.restore();
    } else {
      canvas.drawImageRectOptions(rec.img, src, Skia.XYWHRect(x - ox, yc - oy, w, h), FilterMode.Linear, MipmapMode.None, paint); // smoothed like the browser canvas
    }
  }
  const asPlaced = (r: { wM: number; hM: number; axM: number; ayM: number }, im: SkImage): Placed => ({ img: im, wM: r.wM, hM: r.hM, axM: r.axM, ayM: r.ayM });

  function drawShadow(canvas: SkCanvas, rec: { shadow: Placed & { img: SkImage } } | PlayerRec, lat: number, d: number, k = 1) {
    img.setAlphaf(0.82 * k);
    drawVehicle(canvas, rec.shadow as Placed, lat, d, 0, img);
    img.setAlphaf(1);
  }

  function drawSpeedLines(canvas: SkCanvas, rDist: number) {
    if (g.mode !== 'run') return;
    const k = (g.speed - 38) / (pcfg.maxSpeed - 38);
    if (k <= 0) return;
    const SEG = 9;
    const z0 = Math.floor((rDist + view.dBottom) / SEG);
    const z1 = Math.ceil((rDist + view.dTop * 0.7) / SEG);
    lines.setColor(Skia.Color(`rgba(255,255,255,${Math.min(1, k) * 0.3})`));
    for (let i = z0; i <= z1; i++) {
      for (let s = -1; s <= 1; s += 2) {
        const h = ((i * 73 + (s + 1) * 37) % 101) / 101; // same (sign-keeping) maths as the browser game
        if (h > 0.55) continue;
        const lat = s * (view.roadHalf + 0.9 + h * 6.5);
        const za = i * SEG + h * 4 - rDist;
        const zb = za + 4 + h * 5;
        linePath.moveTo(view.x(lat, za), view.y(za));
        linePath.lineTo(view.x(lat, zb), view.y(zb));
      }
    }
    canvas.drawPath(linePath.detach(), lines);
  }

  function drawPlayer(canvas: SkCanvas, lat: number, tilt: number) {
    if (!me) return;
    const P = g.P;
    const body = asPlaced(me, me.current);
    if (g.mode === 'run' || g.mode === 'attract') {
      const norm = (g.speed - pcfg.attractSpeed) / (pcfg.maxSpeed - pcfg.attractSpeed);
      const len = view.H * (0.05 + 0.11 * Math.max(0, norm));
      const yRear = view.y(-P.l / 2 + 0.2);
      streak.setAlphaf(0.32);
      for (let i = -2; i <= 2; i++) {
        const jitter = Math.sin(g.time * 37 + i * 1.7) * 0.06;
        const x = view.x(lat + i * 0.34 + jitter, -P.l / 2);
        canvas.save();
        canvas.translate(x - 0.8, yRear);
        canvas.scale(1.6, len * (0.7 + 0.3 * Math.abs(Math.sin(i * 2.1))));
        canvas.drawRect(Skia.XYWHRect(0, 0, 1, 1), streak);
        canvas.restore();
      }
    }
    const gh = g.ghost;
    if (gh.active) {
      for (let k = 1; k <= 3; k++) {
        img.setAlphaf(0.18 / k);
        drawVehicle(canvas, body, g.latHist[k * 2] || lat, -k * 1.1, tilt, img);
      }
      img.setBlendMode(BlendMode.Plus); // 'lighter'
      img.setAlphaf(0.55 + 0.15 * Math.sin(g.time * 10));
      drawVehicle(canvas, asPlaced(me.glow, me.glow.img), lat, 0, tilt, img);
      img.setBlendMode(BlendMode.SrcOver);
      const warning = gh.grace > 0 || gh.left < ghcfg.warnSec;
      img.setAlphaf(warning && Math.floor(g.time * 14) % 2 === 0 ? 0.85 : 0.55);
      drawVehicle(canvas, body, lat, 0, tilt, img);
      img.setAlphaf(1);
    } else {
      drawVehicle(canvas, body, lat, 0, tilt, img);
    }
    if (gh.burst > 0 || gh.endBurst > 0) {
      const start = gh.burst > 0;
      const b = start ? gh.burst : gh.endBurst;
      const grow = 1 - b;
      const rx = (P.w / 2 + 0.5 + grow * (start ? 2.6 : 1.4)) * view.pxPerM;
      const ry = rx * 1.75 * ((view.Yp - view.Yh) / (view.K * view.pxPerM));
      ring.setColor(Skia.Color(start ? `rgba(111,227,255,${b * 0.9})` : `rgba(220,248,255,${b * 0.7})`));
      ring.setStrokeWidth(start ? 3 : 2);
      canvas.drawOval(Skia.XYWHRect(view.x(lat, 0) - rx, view.Yp - ry, rx * 2, ry * 2), ring);
    }
    if (g.nearFlash > 0) {
      const xSide = view.x(lat + g.nearSide * (P.w / 2 + 0.25), 0);
      const y0 = view.y(P.l / 2);
      const y1 = view.y(-P.l / 2);
      fill.setColor(Skia.Color(`rgba(198,255,0,${g.nearFlash * 0.85})`));
      canvas.drawRect(Skia.XYWHRect(xSide - 1.5, y0, 3, y1 - y0), fill);
      const f = g.nearFlash;
      fill.setColor(Skia.Color(`rgba(255,255,255,${f * 0.42})`));
      for (let i = 0; i < 3; i++) {
        const xs = view.x(lat + g.nearSide * (P.w / 2 + 0.55 + i * 0.32), 0);
        const len = (y1 - y0) * (0.5 + 0.25 * i) * (0.6 + 0.8 * (1 - f));
        canvas.drawRect(Skia.XYWHRect(xs - 0.6, y0 + (y1 - y0) * (0.15 * i) + (1 - f) * 40, 1.2, len), fill);
      }
    }
  }

  // Crash: a warm bloom where the cars meet, short-lived sparks thrown out
  // from it, and a light screen flash (the browser game uses a full white
  // flash; the app keeps a fifth of it). Drawn from the crash's own clock
  // and fixed hashes — no game randomness, no effect on play.
  const SPARKS = 26;
  const sparkPaths = [Skia.PathBuilder.Make(), Skia.PathBuilder.Make(), Skia.PathBuilder.Make()];
  const sparkPaint = Skia.Paint();
  sparkPaint.setStyle(PaintStyle.Stroke);
  sparkPaint.setStrokeCap(StrokeCap.Round);
  sparkPaint.setAntiAlias(true);
  sparkPaint.setBlendMode(BlendMode.Plus);
  const bloom = Skia.Paint();
  bloom.setBlendMode(BlendMode.Screen);
  const hash = (n: number, k: number) => {
    let h = Math.imul(n * 374761393 + k * 668265263, 1274126177);
    h ^= h >>> 13;
    return ((Math.imul(h, 1103515245) >>> 0) % 10000) / 10000;
  };
  function drawImpact(canvas: SkCanvas, rDist: number, pLat: number) {
    const f = g.flash;
    fill.setColor(Skia.Color(`rgba(255,255,255,${f * 0.18})`));
    canvas.drawRect(Skia.XYWHRect(0, 0, view.W, view.H), fill);
    const car = g.crashCar;
    const d = car ? Math.max(-2, Math.min(4, (car.z - rDist) / 2)) : 0;
    const cx = view.x(car ? (car.lat + pLat) / 2 : pLat, d), cy = view.y(d);
    const r = view.W * (0.34 + 0.3 * (1 - f));
    bloom.setShader(Skia.Shader.MakeRadialGradient({ x: cx, y: cy }, r,
      [Skia.Color('rgba(255,246,232,0.95)'), Skia.Color('rgba(169,223,255,0.35)'), Skia.Color('rgba(169,223,255,0)')], [0, 0.32, 1], TileMode.Clamp));
    bloom.setAlphaf(Math.min(1, f * 1.1));
    canvas.drawRect(Skia.XYWHRect(cx - r, cy - r, r * 2, r * 2), bloom);
    const t = g.crashT;
    const unit = view.pxPerM;
    for (let i = 0; i < SPARKS; i++) {
      const life = 0.28 + hash(i, 5) * 0.5;
      if (t > life) continue;
      const k = t / life;
      // mostly sideways and forward from the contact, like metal scraping
      const side = hash(i, 3) < 0.5 ? -1 : 1;
      const ang = -Math.PI / 2 + side * (0.35 + hash(i, 1) * 1.05);
      const v = unit * (3 + hash(i, 2) * 8);
      const travel = v * t * (1 - k * 0.55);
      const len = Math.max(1.2, v * 0.018 * (1 - k));
      const x = cx + Math.cos(ang) * travel, y = cy + Math.sin(ang) * travel * 0.8;
      const p = sparkPaths[Math.min(2, Math.floor(k * 3))];
      p.moveTo(x, y);
      p.lineTo(x - Math.cos(ang) * len, y - Math.sin(ang) * len * 0.8);
    }
    for (let b = 0; b < 3; b++) {
      sparkPaint.setColor(Skia.Color(b === 0 ? 'rgba(255,236,196,0.9)' : b === 1 ? 'rgba(255,190,112,0.65)' : 'rgba(255,150,72,0.35)'));
      sparkPaint.setStrokeWidth(b === 0 ? 1.4 : 1.1);
      canvas.drawPath(sparkPaths[b].detach(), sparkPaint);
    }
  }

  function render(canvas: SkCanvas, alpha: number) {
    if (!road) return;
    const player = g.player;
    const rDist = g.prevDist + (g.dist - g.prevDist) * alpha;
    const pLat = player.prevLat + (player.lat - player.prevLat) * alpha;
    const pTilt = player.prevTilt + (player.tilt - player.prevTilt) * alpha;
    const dTop = view.dTop + 6;

    canvas.drawRect(Skia.XYWHRect(0, 0, view.W, view.H), ground);
    canvas.save();
    if (g.cam.x || g.cam.y) canvas.translate(g.cam.x, g.cam.y);

    if (envR) envR.renderGround(canvas, rDist, g.time);
    road.render(canvas, rDist);
    if (envR) {
      envR.renderShadows(canvas, rDist);
      envR.renderRails(canvas, rDist);
      envR.renderObjects(canvas, rDist);
    }

    // Like the browser game, drawing sorts the traffic list itself (far → near).
    // The simulation reads that same list, so this keeps both games' behaviour alike.
    const cars = g.traffic.cars;
    cars.sort(byZDesc);

    if (art) {
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        const d = c.prevZ + (c.z - c.prevZ) * alpha - rDist;
        if (d > dTop) continue;
        const rec = art.traffic[c.type];
        if (rec) drawShadow(canvas, { shadow: asPlaced(rec.shadow, rec.shadow.img) }, c.lat, d);
      }
    }
    if (me) drawShadow(canvas, { shadow: asPlaced(me.shadow, me.shadow.img) }, pLat, 0, g.ghost.active ? 0.3 : 1);

    let playerDrawn = false;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const d = c.prevZ + (c.z - c.prevZ) * alpha - rDist;
      if (!playerDrawn && d < 0) { drawPlayer(canvas, pLat, pTilt); playerDrawn = true; }
      if (d > dTop || !art) continue;
      const rec = art.traffic[c.type];
      const sprite = rec?.sprites[c.color];
      if (rec && sprite) drawVehicle(canvas, asPlaced(rec, sprite), c.lat, d, 0, img);
    }
    if (!playerDrawn) drawPlayer(canvas, pLat, pTilt);

    drawSpeedLines(canvas, rDist);
    canvas.drawRect(Skia.XYWHRect(0, 0, view.W, view.H * 0.22), haze);
    canvas.drawRect(Skia.XYWHRect(0, view.H * 0.84, view.W, view.H * 0.16), vignette);
    canvas.restore();

    if (g.crashCar && (g.mode === 'crash' || g.mode === 'over') && g.crashT < 0.8) drawImpact(canvas, rDist, pLat);
    if (g.nearFlash > 0) {
      // a narrow edge light on the side of the miss (lime is the near-miss accent)
      const p = g.nearSide < 0 ? limeL : limeR;
      p.setAlphaf(g.nearFlash * g.nearFlash * 0.16);
      canvas.drawRect(Skia.XYWHRect(g.nearSide < 0 ? 0 : view.W * 0.88, 0, view.W * 0.12, view.H), p);
    }
    const gb = g.ghost.burst;
    if (gb > 0) {
      iceEdge.setAlphaf(gb * 0.22);
      canvas.drawRect(Skia.XYWHRect(0, 0, view.W, view.H), iceEdge);
    }
  }

  return {
    resize,
    setArt(a) { art = a; if (a && road) envR = createEnvironmentRenderer(view, g.env, a.scenery); },
    setPlayer(rec) { me = rec; },
    render,
  };
}
