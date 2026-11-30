// LongDrive — asset loading and sprite preparation.
//
// The art lives in local SVG files (assets/vehicles, assets/scenery).
// At start-up each file is rasterised ONCE into an off-screen canvas at
// the device's real pixel density, in every paint colour it needs.
// During play, drawing a car is then a single cheap image copy.

import { VEHICLES, PAINT } from '../config.js';

const SCENERY = ['palm-a', 'palm-b', 'rock-a', 'rock-b', 'bush-a', 'tree-a'];
const UNIT_M = 0.02; // 1 SVG unit = 2 cm (see the art generator)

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

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
  return res.text();
}

function viewBoxSize(svgText) {
  const m = /viewBox="([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)"/.exec(svgText);
  return m ? { w: parseFloat(m[3]), h: parseFloat(m[4]) } : { w: 100, h: 100 };
}

// Soft drop shadow: a tiny rounded rectangle, drawn enlarged later — the
// browser's smoothing turns it into a soft blur for free.
function makeShadow(wM, lM) {
  const ppm = 8;
  const pad = 0.6;
  const c = canvas((wM + pad * 2) * ppm, (lM + pad * 2) * ppm);
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,1)';
  const r = 0.45 * ppm;
  const x = pad * ppm, y = pad * ppm, w = wM * ppm, h = lM * ppm;
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
  g.fill();
  return { img: c, wM: wM + pad * 2, lM: lM + pad * 2 };
}

function makeVehicleShadow(sprite, wM, lM, color = '#000', pad = 0.8) {
  const ppm = 3.5; // very low resolution → drawn enlarged it becomes a soft blur
  const c = canvas((wM + pad * 2) * ppm, (lM + pad * 2) * ppm);
  const g = c.getContext('2d');
  g.drawImage(sprite, pad * ppm, pad * ppm, wM * ppm, lM * ppm);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  return { img: c, wM: wM + pad * 2, lM: lM + pad * 2 };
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

  const vehicleTypes = Object.keys(VEHICLES);
  const texts = await Promise.all(vehicleTypes.map((t) => fetchText(`assets/vehicles/${t}.svg${q}`)));
  const sceneryTexts = await Promise.all(SCENERY.map((t) => fetchText(`assets/scenery/${t}.svg${q}`)));

  const jobs = [];
  const vehicles = {};
  vehicleTypes.forEach((type, i) => {
    const text = texts[i];
    const vb = viewBoxSize(text);
    const spec = VEHICLES[type];
    const colors = type === 'player' ? ['white'] : spec.colors === 'all' ? Object.keys(PAINT) : spec.colors;
    vehicles[type] = {
      type,
      wM: vb.w * UNIT_M,          // sprite footprint incl. padding
      lM: vb.h * UNIT_M,
      body: spec,                 // collision size
      shadow: makeShadow(spec.w, spec.l),
      sprites: {},
      colors,
    };
    for (const color of colors) {
      jobs.push(
        loadImage(text.split('{{BODY}}').join(PAINT[color])).then((img) => {
          const c = canvas(vb.w * UNIT_M * res, vb.h * UNIT_M * res);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          vehicles[type].sprites[color] = c;
        })
      );
    }
  });

  const scenery = {};
  SCENERY.forEach((name, i) => {
    jobs.push(
      loadImage(sceneryTexts[i]).then((img) => {
        const size = name.startsWith('palm') || name.startsWith('tree') ? 256 : 160;
        const c = canvas(size, size);
        c.getContext('2d').drawImage(img, 0, 0, size, size);
        scenery[name] = { img: c, shadow: makeSilhouette(img, 40) };
      })
    );
  });

  await Promise.all(jobs);

  // Grounding: a soft, car-shaped sun shadow made from each vehicle's own
  // silhouette, plus a tight contact shadow under the body.
  for (const type of vehicleTypes) {
    const v = vehicles[type];
    v.contact = v.shadow;
    v.shadow = makeVehicleShadow(v.sprites[v.colors[0]], v.wM, v.lM);
  }
  // PHASE aura: a soft ice-blue halo made from the player car's silhouette.
  {
    const pv = vehicles.player;
    const glow = makeVehicleShadow(pv.sprites.white, pv.wM, pv.lM, '#6fe3ff', 1.1);
    pv.glow = glow.img;
    pv.glowRec = { wM: glow.wM, lM: glow.lM };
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

  return { vehicles, scenery, streak, res };
}
