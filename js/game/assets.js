// LongDrive — asset loading and sprite preparation.
//
// Vehicles: pre-rendered 3D sprites (assets/vehicles/*.webp, made by
// tools/render-vehicles.py). Scenery: local SVG files (assets/scenery).
// At start-up each file is rasterised ONCE into an off-screen canvas at
// the device's real pixel density, in every paint colour it needs.
// During play, drawing a car is then a single cheap image copy.

import { VEHICLES, PAINT } from '../config.js';

const SCENERY = ['palm-a', 'palm-b', 'rock-a', 'rock-b', 'bush-a', 'tree-a'];

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function loadImage(svgText) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode SVG art')); };
    img.src = url;
  });
}

// A flaky mobile connection should not end the game before it starts:
// every file gets a few attempts with a short pause between them.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function withRetry(task, tries = 3, pauseMs = 400) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await task(i); } catch (err) { last = err; if (i < tries - 1) await wait(pauseMs * (i + 1)); }
  }
  throw last;
}

function fetchText(url) {
  return withRetry(async (i) => {
    // a retry bypasses the HTTP cache in case a broken response was stored
    let res;
    try { res = await fetch(url, i ? { cache: 'reload' } : undefined); } catch (_) { throw new Error(`Could not load ${url} (no connection)`); }
    if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
    return res.text();
  });
}

function viewBoxSize(svgText) {
  const m = /viewBox="([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)"/.exec(svgText);
  return m ? { w: parseFloat(m[3]), h: parseFloat(m[4]) } : { w: 100, h: 100 };
}

// Ghost aura: the car's own silhouette, blurred by drawing it small and
// enlarging it, in one flat colour. Same anchor convention as the sprite.
function makeAura(rec, sprite, color, padM) {
  const ppm = 6;
  const c = canvas((rec.wM + padM * 2) * ppm, (rec.hM + padM * 2) * ppm);
  const g = c.getContext('2d');
  g.drawImage(sprite, padM * ppm, padM * ppm, rec.wM * ppm, rec.hM * ppm);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  return { img: c, wM: rec.wM + padM * 2, hM: rec.hM + padM * 2, axM: rec.axM + padM, ayM: rec.ayM + padM };
}

/** One paint colour of a vehicle sheet: base → paint × light through the mask → clear coat. */
function tintSprite(atlas, m, W, H, hex, tint, tg) {
  if (tint.width < W) tint.width = W;
  if (tint.height < H) tint.height = H;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(atlas, 0, 0, m.w, m.h, 0, 0, W, H);                 // base
  tg.globalCompositeOperation = 'source-over';
  tg.clearRect(0, 0, W, H);
  tg.drawImage(atlas, m.w * 2, 0, m.w, m.h, 0, 0, W, H);          // mask
  tg.globalCompositeOperation = 'source-in';
  tg.fillStyle = hex;
  tg.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'multiply';                          // paint × light
  g.drawImage(tint, 0, 0, W, H, 0, 0, W, H);
  g.globalCompositeOperation = 'destination-in';                    // keep the car's own edges
  g.drawImage(atlas, 0, 0, m.w, m.h, 0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
  g.drawImage(atlas, m.w, 0, m.w, m.h, 0, 0, W, H);               // clear coat + glow
  return c;
}

function loadBitmap(url) {
  return withRetry((i) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = i ? `${url}${url.includes('?') ? '&' : '?'}r=${i}` : url;
  }));
}

// Silhouette of an image at low resolution → soft shadow for palms/trees.
function makeSilhouette(img, size) {
  const c = canvas(size, size);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, size, size);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  return c;
}

/**
 * Loads and prepares every sprite. `pxPerMetre` is the on-screen scale at
 * the player's depth multiplied by the device pixel ratio.
 */
export async function loadAssets({ version, pxPerMetre }) {
  const res = Math.max(40, Math.min(100, pxPerMetre * 1.15));
  const q = `?v=${version}`;

  // Vehicles (Stage 2.2): pre-rendered 3D sprites from tools/render-vehicles.py.
  // Each atlas holds three panels: lit base (paint stored as grey light),
  // clear-coat/glow layer and paint mask. Every paint colour is made once
  // here: base → paint multiplied in through the mask → clear coat on top.
  const vehicleTypes = Object.keys(VEHICLES);
  const meta = JSON.parse(await fetchText(`assets/vehicles/vehicles.json${q}`));
  const sinElev = meta._.sinElev;
  const [atlases, shadowImgs] = await Promise.all([
    Promise.all(vehicleTypes.map((t) => loadBitmap(`assets/vehicles/${t}.webp${q}`))),
    Promise.all(vehicleTypes.map((t) => loadBitmap(`assets/vehicles/${t}-shadow.webp${q}`))),
  ]);
  // Scenery is decoration: a file that still fails after retries is left
  // out (the roadside just has fewer kinds of plant) instead of stopping the game.
  const sceneryTexts = await Promise.all(SCENERY.map((t) => fetchText(`assets/scenery/${t}.svg${q}`).catch(() => null)));

  const jobs = [];
  const vehicles = {};
  const tint = canvas(8, 8);
  const tg = tint.getContext('2d');
  vehicleTypes.forEach((type, i) => {
    const m = meta[type];
    const spec = VEHICLES[type];
    const atlas = atlases[i];
    const colors = type === 'player' ? ['white'] : spec.colors === 'all' ? Object.keys(PAINT) : spec.colors;
    const sm = m.shadow;
    const rec = {
      type,
      wM: m.w / m.ppm,            // sprite size in metres (height = screen metres)
      hM: m.h / m.ppm,
      axM: m.ax / m.ppm,          // ground centre of the car inside the sprite
      ayM: m.ay / m.ppm,
      body: spec,                 // collision size (unchanged by the art)
      sprites: {},
      colors,
      shadow: { img: shadowImgs[i], wM: sm.w / sm.ppm, hM: sm.h / sm.ppm, axM: sm.ax / sm.ppm, ayM: sm.ay / sm.ppm },
    };
    vehicles[type] = rec;
    const W = Math.max(8, Math.round(rec.wM * res));
    const H = Math.max(8, Math.round(rec.hM * res));
    if (tint.width < W) tint.width = W;
    if (tint.height < H) tint.height = H;
    for (const color of colors) rec.sprites[color] = tintSprite(atlas, m, W, H, PAINT[color], tint, tg);
  });

  const scenery = {};
  SCENERY.forEach((name, i) => {
    if (!sceneryTexts[i]) return;
    jobs.push(
      loadImage(sceneryTexts[i]).then((img) => {
        const size = name.startsWith('palm') || name.startsWith('tree') ? 256 : 160;
        const c = canvas(size, size);
        c.getContext('2d').drawImage(img, 0, 0, size, size);
        scenery[name] = { img: c, shadow: makeSilhouette(img, 40) };
      }).catch(() => {})
    );
  });

  await Promise.all(jobs);

  // GHOST aura: a soft ice-blue halo made from the player car's silhouette.
  {
    const pv = vehicles.player;
    const aura = makeAura(pv, pv.sprites.white, '#6fe3ff', 0.9);
    pv.glow = aura.img;
    pv.glowRec = aura;
  }

  // Motion streak (behind the player car): vertical fade, white.
  const streak = canvas(4, 64);
  {
    const g = streak.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 4, 64);
  }

  /**
   * The player's car (Stage 2.5 garage): any garage sprite type in one paint.
   * Loaded on demand; returns a record shaped like a traffic vehicle with
   * `sprites.current` and the Ghost aura. `body` = collision size {w, l}.
   */
  async function loadPlayer(type, hex, body) {
    const m = meta[type];
    if (!m) throw new Error(`No vehicle sheet for ${type}`);
    const [atlas, shadowImg] = await Promise.all([
      loadBitmap(`assets/vehicles/${type}.webp${q}`),
      loadBitmap(`assets/vehicles/${type}-shadow.webp${q}`),
    ]);
    const sm = m.shadow;
    const rec = {
      type,
      wM: m.w / m.ppm, hM: m.h / m.ppm, axM: m.ax / m.ppm, ayM: m.ay / m.ppm,
      body,
      sprites: {},
      colors: ['current'],
      shadow: { img: shadowImg, wM: sm.w / sm.ppm, hM: sm.h / sm.ppm, axM: sm.ax / sm.ppm, ayM: sm.ay / sm.ppm },
    };
    const W = Math.max(8, Math.round(rec.wM * res));
    const H = Math.max(8, Math.round(rec.hM * res));
    const t = canvas(W, H);
    rec.sprites.current = tintSprite(atlas, m, W, H, hex, t, t.getContext('2d'));
    const aura = makeAura(rec, rec.sprites.current, '#6fe3ff', 0.9);
    rec.glow = aura.img;
    rec.glowRec = aura;
    return rec;
  }

  return { vehicles, scenery, streak, res, sinElev, loadPlayer };
}
