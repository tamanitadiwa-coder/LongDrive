// LongDrive — the roadside world: seeded zones (coast, cliffs, forest,
// bridge) that cross-fade over 180 m, and the palms, trees, bushes and
// rocks placed ahead as you drive. Logic only (drawing: render/environment.ts).
// Port of js/game/environment.js. It draws from the run's random numbers
// in the same order as the browser game, which keeps traffic identical too.
import type { Rng } from './rng.ts';
import type { View } from './view.ts';

export const TRANSITION = 180;
export interface Side { land: readonly number[]; shore: number; density: number; objects: readonly (readonly [string, number])[] }
export interface Zone { rail: 'metal' | 'concrete'; left: Side; right: Side }
export const ZONES: Record<string, Zone> = {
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
export const SEA = [14, 46, 58] as const;
export const SEA_DEEP = [10, 36, 47] as const;
const ORDER = ['coast', 'cliffs', 'forest', 'bridge'];
export const SPRITES: Record<string, string[]> = { palm: ['palm-a', 'palm-b'], tree: ['tree-a'], bush: ['bush-a'], rock: ['rock-a', 'rock-b'] };
const SIZE: Record<string, [number, number]> = { palm: [7, 10.5], tree: [6, 9.5], bush: [2.8, 5], rock: [3, 7] };
const CASTS_SHADOW: Record<string, boolean> = { palm: true, tree: true, bush: false, rock: false };

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export interface SceneryObject { z: number; kind: string; sprite: string; size: number; lat: number; rot: number; shadow: boolean }
export interface Blend { cur: Zone; prev: Zone; w: number; curName: string }

export interface Environment {
  objects: SceneryObject[];
  railLat(): number;
  reset(r: Rng, startDist: number): void;
  update(dist: number): void;
  blendAt(z: number): Blend;
  zoneAt(z: number): string;
}

export function createEnvironment(view: View): Environment {
  const railLat = () => view.roadHalf + 0.95;
  const zones: { start: number; name: string }[] = [];
  let rng: Rng = null as unknown as Rng;

  function buildSchedule(r: Rng) {
    rng = r;
    zones.length = 0;
    let z = -200;
    let name = 'coast';
    zones.push({ start: z, name });
    z += 900;
    for (let i = 0; i < 400; i++) {
      let next: string;
      do { next = ORDER[Math.floor(rng.next() * ORDER.length)]; } while (next === name);
      name = next;
      zones.push({ start: z, name });
      z += name === 'bridge' ? rng.range(420, 700) : rng.range(700, 1300);
    }
  }

  function extendSchedule(count: number) {
    const last = zones[zones.length - 1];
    let name = last.name;
    let z = last.start + (name === 'bridge' ? rng.range(420, 700) : rng.range(700, 1300));
    for (let i = 0; i < count; i++) {
      let next: string;
      do { next = ORDER[Math.floor(rng.next() * ORDER.length)]; } while (next === name);
      name = next;
      zones.push({ start: z, name });
      z += name === 'bridge' ? rng.range(420, 700) : rng.range(700, 1300);
    }
  }

  let zi = 0;
  function zoneIndexAt(z: number): number {
    if (zi >= zones.length) zi = zones.length - 1;
    if (zones.length - zi < 8 && z > zones[zones.length - 8].start) extendSchedule(100);
    while (zi > 0 && zones[zi].start > z) zi--;
    while (zi < zones.length - 1 && zones[zi + 1].start <= z) zi++;
    return zi;
  }

  const blend: Blend = { cur: ZONES.coast, prev: ZONES.coast, w: 1, curName: 'coast' };
  function blendAt(z: number): Blend {
    const i = zoneIndexAt(z);
    const zone = zones[i];
    blend.cur = ZONES[zone.name];
    blend.curName = zone.name;
    blend.prev = i > 0 ? ZONES[zones[i - 1].name] : blend.cur;
    blend.w = smooth((z - zone.start) / TRANSITION);
    return blend;
  }

  const objects: SceneryObject[] = [];
  const pool: SceneryObject[] = [];
  let cursor = 0;

  function pickWeighted(list: Side['objects'], u: number): string {
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
      acc += list[i][1];
      if (u <= acc) return list[i][0];
    }
    return list[list.length - 1][0];
  }

  function spawnAt(z: number, sideSign: number) {
    const b = blendAt(z);
    const useCur = rng.next() < b.w;
    const zone = useCur ? b.cur : b.prev;
    const side = sideSign < 0 ? zone.left : zone.right;
    if (side.density <= 0 || rng.next() > side.density) return;
    const shore = side.shore;
    let kind = pickWeighted(side.objects, rng.next());
    const rail = railLat();
    const near = 1.3;
    const far = Math.min(shore - 0.4, 24);
    if (shore < 20) kind = 'rock';
    if (far <= near + 0.3) return;
    const o = pool.pop() || ({} as SceneryObject);
    o.z = z;
    o.kind = kind;
    const names = SPRITES[kind];
    o.sprite = names[Math.floor(rng.next() * names.length)];
    const [s0, s1] = SIZE[kind];
    o.size = rng.range(s0, s1) * (shore < 20 ? 0.85 : 1);
    const minCentre = Math.max(near, kind === 'palm' || kind === 'tree' ? o.size * 0.32 : o.size * 0.42);
    const u = rng.next();
    const out = minCentre + (far - minCentre) * u * u;
    if (out > far) return;
    o.lat = sideSign * (rail + out);
    o.rot = rng.range(0, Math.PI * 2);
    o.shadow = CASTS_SHADOW[kind];
    objects.push(o);
  }

  function reset(r: Rng, startDist: number) {
    buildSchedule(r);
    zi = 0;
    while (objects.length) pool.push(objects.pop()!);
    cursor = startDist + view.dBottom - 20;
    update(startDist);
  }

  function update(dist: number) {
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

  return { objects, railLat, reset, update, blendAt, zoneAt: (z) => zones[zoneIndexAt(z)].name };
}
