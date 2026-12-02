// LongDrive — roadside environment.
//
// The route is a seeded sequence of zones (coast, cliffs, forest, bridge).
// Each zone blends into the next over ~180 m: ground colours cross-fade,
// the coastline sweeps in or out, and scenery switches gradually. Every
// object is anchored to a real world distance, so nothing ever resets
// or repeats as a loop — the road just keeps going.

import { hash01 } from './rng.js';

const TRANSITION = 180;

// Each side: land colour, how far land extends from the rail before the
// sea begins (80 = no sea), and weighted scenery.
const ZONES = {
  coast: {
    rail: 'metal',
    left: { land: [54, 56, 44], shore: 80, density: 1, objects: [['palm', 0.4], ['rock', 0.32], ['bush', 0.28]] },
    right: { land: [70, 66, 60], shore: 6.5, density: 1, objects: [['rock', 1]] },
  },
  cliffs: {
    rail: 'metal',
    left: { land: [74, 68, 60], shore: 80, density: 1, objects: [['rock', 0.55], ['bush', 0.3], ['palm', 0.15]] },
    right: { land: [64, 60, 54], shore: 13, density: 0.9, objects: [['rock', 0.7], ['bush', 0.3]] },
  },
  forest: {
    rail: 'metal',
    left: { land: [30, 42, 28], shore: 80, density: 1, objects: [['tree', 0.55], ['bush', 0.33], ['palm', 0.12]] },
    right: { land: [28, 40, 27], shore: 80, density: 1, objects: [['tree', 0.5], ['bush', 0.4], ['rock', 0.1]] },
  },
  bridge: {
    rail: 'concrete',
    left: { land: [70, 73, 76], shore: 0.6, density: 0, objects: [] },
    right: { land: [70, 73, 76], shore: 0.6, density: 0, objects: [] },
  },
};
const SEA = [14, 46, 58];
const SEA_DEEP = [10, 36, 47];
const ORDER = ['coast', 'cliffs', 'forest', 'bridge'];

const SPRITES = {
  palm: ['palm-a', 'palm-b'],
  tree: ['tree-a'],
  bush: ['bush-a'],
  rock: ['rock-a', 'rock-b'],
};
const SIZE = { palm: [7, 10.5], tree: [6, 9.5], bush: [2.8, 5], rock: [3, 7] };
const CASTS_SHADOW = { palm: true, tree: true, bush: false, rock: false };

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function createEnvironment(view, assets, cfg) {
  const LW = cfg.laneWidth;
  const railLat = () => view.roadHalf + 0.95;

  // ---------- Zone schedule ----------
  const zones = []; // { start, name }
  let rng = null;

  function buildSchedule(r) {
    rng = r;
    zones.length = 0;
    let z = -200;
    let name = 'coast';
    zones.push({ start: z, name });
    z += 900;
    for (let i = 0; i < 400; i++) {
      let next;
      do { next = ORDER[Math.floor(rng.next() * ORDER.length)]; } while (next === name);
      name = next;
      zones.push({ start: z, name });
      z += name === 'bridge' ? rng.range(420, 700) : rng.range(700, 1300);
    }
  }

  // The route never runs out: when the player (or the start screen, left
  // running for hours) nears the end of the schedule, more zones are added.
  function extendSchedule(count) {
    const last = zones[zones.length - 1];
    let name = last.name;
    let z = last.start + (name === 'bridge' ? rng.range(420, 700) : rng.range(700, 1300));
    for (let i = 0; i < count; i++) {
      let next;
      do { next = ORDER[Math.floor(rng.next() * ORDER.length)]; } while (next === name);
      name = next;
      zones.push({ start: z, name });
      z += name === 'bridge' ? rng.range(420, 700) : rng.range(700, 1300);
    }
  }

  let zi = 0; // cached zone index for fast lookups
  function zoneIndexAt(z) {
    if (zi >= zones.length) zi = zones.length - 1;
    if (zones.length - zi < 8 && z > zones[zones.length - 8].start) extendSchedule(100);
    while (zi > 0 && zones[zi].start > z) zi--;
    while (zi < zones.length - 1 && zones[zi + 1].start <= z) zi++;
    return zi;
  }

  // Blend descriptor at world z (reused object — no allocation).
  const blend = { cur: ZONES.coast, prev: ZONES.coast, w: 1, curName: 'coast' };
  function blendAt(z) {
    const i = zoneIndexAt(z);
    const zone = zones[i];
    blend.cur = ZONES[zone.name];
    blend.curName = zone.name;
    blend.prev = i > 0 ? ZONES[zones[i - 1].name] : blend.cur;
    blend.w = smooth((z - zone.start) / TRANSITION);
    return blend;
  }

  // ---------- Colour cache (avoids building strings every frame) ----------
  const colorCache = new Map();
  function rgb(r, g, b) {
    r = r | 0; g = g | 0; b = b | 0;
    const key = (r << 16) | (g << 8) | b;
    let s = colorCache.get(key);
    if (!s) {
      s = `rgb(${r},${g},${b})`;
      if (colorCache.size < 4000) colorCache.set(key, s);
    }
    return s;
  }

  // ---------- Scenery objects (pooled, world-anchored) ----------
  const objects = [];
  const pool = [];
  let cursor = 0;

  function pickWeighted(list, u) {
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
      acc += list[i][1];
      if (u <= acc) return list[i][0];
    }
    return list[list.length - 1][0];
  }

  function spawnAt(z, sideSign) {
    const b = blendAt(z);
    const useCur = rng.next() < b.w;
    const zone = useCur ? b.cur : b.prev;
    const side = sideSign < 0 ? zone.left : zone.right;
    if (side.density <= 0 || rng.next() > side.density) return;
    const shore = useCur ? side.shore : side.shore;
    let kind = pickWeighted(side.objects, rng.next());
    const rail = railLat();
    let near = 1.3;
    let far = Math.min(shore - 0.4, 24);
    if (shore < 20) kind = 'rock'; // the strip between rail and sea is rocky shore
    if (far <= near + 0.3) return;
    const o = pool.pop() || {};
    o.z = z;
    o.kind = kind;
    const names = SPRITES[kind];
    o.sprite = names[Math.floor(rng.next() * names.length)];
    const [s0, s1] = SIZE[kind];
    o.size = rng.range(s0, s1) * (shore < 20 ? 0.85 : 1);
    // Canopies may overhang the rail and shoulder like the reference, but
    // never reach the lanes: keep the object's edge outside the edge line.
    const minCentre = Math.max(near, kind === 'palm' || kind === 'tree' ? o.size * 0.32 : o.size * 0.42);
    // Most objects hug the roadside (that is what you see); some sit further out.
    const u = rng.next();
    const out = minCentre + (far - minCentre) * u * u;
    if (out > far) return;
    o.lat = sideSign * (rail + out);
    o.rot = rng.range(0, Math.PI * 2);
    o.shadow = CASTS_SHADOW[kind];
    objects.push(o);
  }

  function reset(r, startDist) {
    buildSchedule(r);
    zi = 0;
    while (objects.length) pool.push(objects.pop());
    cursor = startDist + view.dBottom - 20;
    update(startDist);
  }

  function update(dist) {
    const ahead = dist + view.dTop + 14;
    while (cursor < ahead) {
      cursor += rng.range(1.3, 2.8);
      spawnAt(cursor, -1);
      spawnAt(cursor + rng.range(0, 1.2), 1);
    }
    const behind = dist + view.dBottom - 14;
    let n = 0;
    while (n < objects.length && objects[n].z < behind) n++;
    if (n) {
      for (let i = 0; i < n; i++) pool.push(objects[i]);
      objects.splice(0, n);
    }
  }

  // ---------- Drawing helpers ----------
  function quad(ctx, latA, latB, dA, dB) {
    const pa = view.K / (view.K + dA);
    const pb = view.K / (view.K + dB);
    const ya = view.Yh + (view.Yp - view.Yh) * pa;
    const yb = view.Yh + (view.Yp - view.Yh) * pb;
    const cx = view.W * 0.5;
    const k = view.pxPerM;
    ctx.moveTo(cx + latA * k * pa, ya);
    ctx.lineTo(cx + latB * k * pa, ya);
    ctx.lineTo(cx + latB * k * pb, yb);
    ctx.lineTo(cx + latA * k * pb, yb);
    ctx.closePath();
  }

  const BAND = 7;

  function renderGround(ctx, dist, time) {
    const d0 = view.dBottom - 2;
    const d1 = view.dTop + 2;
    const rail = railLat();
    const FAR = 120;
    const k0 = Math.floor((dist + d0) / BAND);
    const k1 = Math.ceil((dist + d1) / BAND);
    for (let side = -1; side <= 1; side += 2) {
      for (let k = k0; k <= k1; k++) {
        const za = k * BAND;
        const dA = Math.max(za - dist, d0);
        const dB = Math.min(za + BAND - dist + 0.4, d1);
        if (dB <= dA) continue;
        const b = blendAt(za + BAND * 0.5);
        const cs = side < 0 ? b.cur.left : b.cur.right;
        const ps = side < 0 ? b.prev.left : b.prev.right;
        const w = b.w;
        const shore = ps.shore + (cs.shore - ps.shore) * w;
        // Land
        const lr = ps.land[0] + (cs.land[0] - ps.land[0]) * w;
        const lg = ps.land[1] + (cs.land[1] - ps.land[1]) * w;
        const lb = ps.land[2] + (cs.land[2] - ps.land[2]) * w;
        const landEnd = Math.min(rail + shore, FAR);
        ctx.fillStyle = rgb(lr, lg, lb);
        ctx.beginPath();
        quad(ctx, side * (view.roadHalf - 0.2), side * landEnd, dA, dB);
        ctx.fill();
        if (landEnd < FAR) {
          // Sea, slightly deeper further out
          ctx.fillStyle = rgb(SEA[0], SEA[1], SEA[2]);
          ctx.beginPath();
          quad(ctx, side * landEnd, side * (landEnd + 9), dA, dB);
          ctx.fill();
          ctx.fillStyle = rgb(SEA_DEEP[0], SEA_DEEP[1], SEA_DEEP[2]);
          ctx.beginPath();
          quad(ctx, side * (landEnd + 9), side * FAR, dA, dB);
          ctx.fill();
        }
      }
    }

    // Terrain variation on land (world-anchored soft patches)
    for (let tone = 0; tone < 2; tone++) {
      ctx.fillStyle = tone ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.beginPath();
      const t0 = Math.floor((dist + d0) / 3);
      const t1 = Math.ceil((dist + d1) / 3);
      for (let i = t0; i <= t1; i++) {
        for (let side = -1; side <= 1; side += 2) {
          const h = hash01(i, side * 5 + tone * 17 + 101);
          if (h > 0.7) continue;
          const z = i * 3 - dist;
          const lat = railLat() + 1 + hash01(i, side + tone * 9 + 77) * 26;
          const w = 1.5 + h * 5;
          const b = blendAt(i * 3);
          const cs = side < 0 ? b.cur.left : b.cur.right;
          if (lat > railLat() + cs.shore) continue;
          quad(ctx, side * lat, side * (lat + w), z, z + 1.2 + h * 3);
        }
      }
      ctx.fill();
    }

    // Surf and wave lines (world-anchored, gently drifting)
    ctx.fillStyle = 'rgba(235,245,245,0.16)';
    ctx.beginPath();
    const W0 = Math.floor((dist + d0) / 4);
    const W1 = Math.ceil((dist + d1) / 4);
    for (let i = W0; i <= W1; i++) {
      const z = i * 4;
      const b = blendAt(z);
      for (let side = -1; side <= 1; side += 2) {
        const cs = side < 0 ? b.cur.left : b.cur.right;
        const ps = side < 0 ? b.prev.left : b.prev.right;
        const shore = ps.shore + (cs.shore - ps.shore) * b.w;
        if (shore > 40) continue;
        const edge = railLat() + shore;
        const dz = z - dist;
        // foam hugging the shore (not under a bridge deck)
        if (shore > 2) {
          const hf = hash01(i, side + 7);
          const fw = 0.3 + hf * 0.9;
          const wob = Math.sin(time * 1.3 + i * 0.7) * 0.25;
          quad(ctx, side * (edge - 0.1 + wob), side * (edge + fw + wob), dz, dz + 2.5 + hf * 2);
        }
        // open-water wave streaks
        const hw = hash01(i, side + 31);
        if (hw < 0.45) {
          const lat = edge + 3 + hash01(i, side + 53) * 30;
          const drift = (time * 0.6 + hw * 10) % 3;
          quad(ctx, side * (lat + drift), side * (lat + drift + 2 + hw * 3), dz + 1, dz + 1.12);
        }
      }
    }
    ctx.fill();
  }

  function renderShadows(ctx, dist) {
    ctx.globalAlpha = 0.3;
    for (let i = objects.length - 1; i >= 0; i--) {
      const o = objects[i];
      if (!o.shadow || !assets.scenery[o.sprite]) continue; // missing art: skip, never crash
      const d = o.z - dist - 2.2;
      if (d < view.dBottom - 8 || d > view.dTop + 8) continue;
      const lat = o.lat + 2.6;
      const p = view.K / (view.K + d);
      const sz = o.size * view.pxPerM * p * 1.05;
      const fy = squash(d);
      const x = view.W * 0.5 + lat * view.pxPerM * p;
      const y = view.y(d);
      ctx.drawImage(assets.scenery[o.sprite].shadow, x - sz / 2, y - (sz * fy) / 2, sz, sz * fy);
    }
    ctx.globalAlpha = 1;
  }

  // Vertical foreshortening ratio at depth d (top-down art looks right on the tilted plane).
  function squash(d) {
    return (view.Yp - view.Yh) / ((view.K + d) * view.pxPerM);
  }

  function renderRails(ctx, dist) {
    const d0 = view.dBottom - 2;
    const d1 = view.dTop + 2;
    const rail = railLat();
    const k0 = Math.floor((dist + d0) / BAND);
    const k1 = Math.ceil((dist + d1) / BAND);

    // Rail bodies (style follows the zone)
    for (let k = k0; k <= k1; k++) {
      const za = k * BAND;
      const dA = Math.max(za - dist, d0);
      const dB = Math.min(za + BAND - dist + 0.3, d1);
      if (dB <= dA) continue;
      const b = blendAt(za + BAND * 0.5);
      const concrete = (b.w > 0.5 ? b.cur : b.prev).rail === 'concrete';
      for (let side = -1; side <= 1; side += 2) {
        const r = side * rail;
        if (concrete) {
          ctx.fillStyle = '#7d8186';
          ctx.beginPath(); quad(ctx, r - 0.32, r + 0.32, dA, dB); ctx.fill();
          ctx.fillStyle = '#a7abb0';
          ctx.beginPath(); quad(ctx, r - 0.12, r + 0.16, dA, dB); ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(0,0,0,0.28)'; // rail shadow (sun from upper left)
          ctx.beginPath(); quad(ctx, r + 0.12, r + 0.5, dA, dB); ctx.fill();
          ctx.fillStyle = '#b4b8bd';
          ctx.beginPath(); quad(ctx, r - 0.12, r + 0.12, dA, dB); ctx.fill();
        }
      }
    }

    // Posts / joints every 4 m — the strongest sense of speed at the edges
    ctx.fillStyle = '#5d6167';
    ctx.beginPath();
    const p0 = Math.floor((dist + d0) / 4);
    const p1 = Math.ceil((dist + d1) / 4);
    for (let i = p0; i <= p1; i++) {
      const d = i * 4 - dist;
      for (let side = -1; side <= 1; side += 2) {
        const r = side * rail;
        quad(ctx, r - 0.16, r + 0.16, d, d + 0.22);
      }
    }
    ctx.fill();

    // Bridge lamp posts: pole + arm and a long shadow across the shoulder
    const l0 = Math.floor((dist + d0) / 32);
    const l1 = Math.ceil((dist + d1) / 32);
    for (let i = l0; i <= l1; i++) {
      const z = i * 32;
      const b = blendAt(z);
      if ((b.w > 0.5 ? b.curName : null) !== 'bridge') continue;
      const d = z - dist;
      for (let side = -1; side <= 1; side += 2) {
        const r = side * rail;
        ctx.fillStyle = 'rgba(0,0,0,0.2)';
        ctx.beginPath();
        quad(ctx, r - side * 0.2, r - side * 4.6, d - 0.35, d - 0.6); // thin pole shadow across the shoulder
        ctx.fill();
        ctx.fillStyle = '#2a2d31';
        ctx.beginPath();
        quad(ctx, r - side * 1.6, r + side * 0.1, d, d + 0.18);
        ctx.fill();
        ctx.fillStyle = '#e8ecef';
        ctx.beginPath();
        quad(ctx, r - side * 1.75, r - side * 1.25, d - 0.05, d + 0.25);
        ctx.fill();
      }
    }
  }

  function renderObjects(ctx, dist) {
    for (let i = objects.length - 1; i >= 0; i--) {
      const o = objects[i];
      const art = assets.scenery[o.sprite];
      if (!art) continue;
      const d = o.z - dist;
      if (d < view.dBottom - 8 || d > view.dTop + 8) continue;
      const p = view.K / (view.K + d);
      const sz = o.size * view.pxPerM * p;
      const fy = squash(d);
      const x = view.W * 0.5 + o.lat * view.pxPerM * p;
      const y = view.y(d);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, fy);
      ctx.rotate(o.rot);
      ctx.drawImage(art.img, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }
  }

  return {
    reset,
    update,
    renderGround,
    renderShadows,
    renderRails,
    renderObjects,
    zoneAt: (z) => zones[zoneIndexAt(z)].name,
    get objectCount() { return objects.length; },
  };
}
