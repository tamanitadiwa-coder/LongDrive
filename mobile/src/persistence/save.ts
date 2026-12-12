// LongDrive — the player's save on the phone.
//
// The shape is the browser game's schema 4 (js/core/storage.js), so a later
// phase can exchange progress with the existing cloud save unchanged. This
// first version keeps the fields the app uses today; unknown fields from a
// newer save are kept as they are and written back untouched.
//
// Storage: AsyncStorage (works in Expo Go). Every write is sealed with the
// same FNV-1a checksum as the browser game and also kept as a backup copy,
// so a torn write falls back to the last good copy instead of losing progress.
// Sign-in tokens never go in here — they belong in the device keychain
// (expo-secure-store) when accounts arrive.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GARAGE } from '../engine/config.generated';

export const SCHEMA = 4;
const KEY = 'longdrive.save';
const BACKUP = 'longdrive.save.backup';

export type PaintId = keyof typeof GARAGE.paints;
export type CarId = (typeof GARAGE.cars)[number]['id'];

export interface SaveData {
  version: number;
  best: number;
  settings: { sound: boolean; haptics: boolean };
  stats: { runs: number; nearMisses: number; bestCombo: number; abandoned: number };
  records: { bestDistance: number; bestNearMisses: number };
  career: { score: number; ghostCapacity: number; distance: number; lastRunId: string };
  garage: {
    selected: CarId;
    owned: Record<string, boolean>;
    paint: Record<string, PaintId>;
    paints: Record<string, boolean>;
  };
  meta: { rev: number; savedAt: number };
  [extra: string]: unknown;
}

export function defaults(): SaveData {
  const paints: Record<string, boolean> = {};
  for (const [id, p] of Object.entries(GARAGE.paints)) paints[id] = !p.unlockKm;
  const owned: Record<string, boolean> = {};
  const paint: Record<string, PaintId> = {};
  for (const c of GARAGE.cars) {
    owned[c.id] = c.unlockKm === 0;
    paint[c.id] = (paints[c.paint] ? c.paint : 'white') as PaintId;
  }
  return {
    version: SCHEMA,
    best: 0,
    settings: { sound: true, haptics: true },
    stats: { runs: 0, nearMisses: 0, bestCombo: 0, abandoned: 0 },
    records: { bestDistance: 0, bestNearMisses: 0 },
    career: { score: 0, ghostCapacity: 1, distance: 0, lastRunId: '' },
    garage: { selected: GARAGE.cars[0].id, owned, paint, paints },
    meta: { rev: 0, savedAt: 0 },
  };
}

/** FNV-1a 32-bit, identical to the browser game's checksum (detects torn writes, not security). */
export function checksum(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
const SUM_TAIL = /,"_sum":"([0-9a-f]{8})"\}$/;
export function seal(data: unknown): string {
  const json = JSON.stringify(data);
  return json.slice(0, -1) + `,"_sum":"${checksum(json)}"}`;
}
export function unseal(raw: string): string {
  const m = SUM_TAIL.exec(raw);
  if (!m) return raw;
  const body = raw.slice(0, m.index) + '}';
  if (checksum(body) !== m[1]) throw new Error('checksum mismatch');
  return body;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);

/** Merges a stored save over the defaults, keeping only valid values (never trusts the shape). */
export function normalise(saved: unknown): SaveData {
  const d = defaults();
  if (!isObj(saved)) return d;
  const out: SaveData = { ...saved, ...d } as SaveData; // unknown fields survive, known ones are rebuilt below
  out.best = num(saved.best);
  const s = isObj(saved.settings) ? saved.settings : {};
  out.settings = { sound: s.sound !== false, haptics: s.haptics !== false };
  const st = isObj(saved.stats) ? saved.stats : {};
  out.stats = { runs: num(st.runs), nearMisses: num(st.nearMisses), bestCombo: num(st.bestCombo), abandoned: num(st.abandoned) };
  const r = isObj(saved.records) ? saved.records : {};
  out.records = { bestDistance: num(r.bestDistance), bestNearMisses: num(r.bestNearMisses) };
  const c = isObj(saved.career) ? saved.career : {};
  out.career = {
    score: num(c.score),
    ghostCapacity: Math.min(3, Math.max(1, num(c.ghostCapacity, 1))),
    distance: num(c.distance),
    lastRunId: typeof c.lastRunId === 'string' ? c.lastRunId : '',
  };
  const g = isObj(saved.garage) ? saved.garage : {};
  for (const car of GARAGE.cars) {
    if (isObj(g.owned) && g.owned[car.id] === true) out.garage.owned[car.id] = true;
  }
  for (const p of Object.keys(GARAGE.paints)) {
    if (isObj(g.paints) && g.paints[p] === true) out.garage.paints[p] = true;
  }
  for (const car of GARAGE.cars) {
    const want = isObj(g.paint) ? g.paint[car.id] : undefined;
    if (typeof want === 'string' && want in GARAGE.paints && out.garage.paints[want]) out.garage.paint[car.id] = want as PaintId;
  }
  if (typeof g.selected === 'string' && out.garage.owned[g.selected]) out.garage.selected = g.selected as CarId;
  const m = isObj(saved.meta) ? saved.meta : {};
  out.meta = { rev: num(m.rev), savedAt: num(m.savedAt) };
  out.version = SCHEMA;
  return applyUnlocks(out);
}

/** Cars and paints unlock by career distance and stay unlocked forever (same rule as the browser game). */
export function applyUnlocks(d: SaveData): SaveData {
  const km = d.career.distance / 1000;
  for (const c of GARAGE.cars) if (km >= c.unlockKm) d.garage.owned[c.id] = true;
  for (const [id, p] of Object.entries(GARAGE.paints)) if (km >= p.unlockKm) d.garage.paints[id] = true;
  return d;
}

function parse(raw: string | null): SaveData | null {
  if (!raw) return null;
  return normalise(JSON.parse(unseal(raw)));
}

/** Loads the save: main copy, else the backup, else a fresh save. Never throws. */
export async function loadSave(): Promise<SaveData> {
  for (const key of [KEY, BACKUP]) {
    try {
      const d = parse(await AsyncStorage.getItem(key));
      if (d) return d;
    } catch (_) {
      // damaged copy: try the next one
    }
  }
  return defaults();
}

let queue: Promise<void> = Promise.resolve();
/** Writes the save (main copy, then backup). Writes are serialised so they never interleave. */
export function writeSave(d: SaveData): Promise<void> {
  d.meta.rev += 1;
  d.meta.savedAt = Date.now();
  const text = seal(d);
  queue = queue.then(async () => {
    await AsyncStorage.setItem(KEY, text);
    await AsyncStorage.setItem(BACKUP, text);
  }).catch(() => {});
  return queue;
}
