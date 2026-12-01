// Save data + Garage progression (Node, no browser): migration from v1,
// cumulative distance, unlocks, selection/paint persistence, failure safety.
import { CONFIG, GARAGE } from '../js/config.js';
import { createStorage } from '../js/core/storage.js';

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? `  [${detail}]` : '')); };

// Minimal localStorage shim
function shim(initial = {}) {
  const m = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
  return m;
}
const KEY = CONFIG.storage.key;
const open = () => createStorage({ ...CONFIG.storage, maxGhostCapacity: CONFIG.ghost.maxCapacity, garage: GARAGE });

// ---------- 1. A real v1 save (as written by v0.2.x – v0.3.2) ----------
const V1 = {
  version: 1, best: 4321,
  settings: { sound: true },
  stats: { runs: 37, nearMisses: 40, bestCombo: 6 },
  career: { score: 52000, ghostCapacity: 3, lastRunId: 'abc-123' },
};
{
  const m = shim({ [KEY]: JSON.stringify(V1), [KEY + '.bak']: JSON.stringify(V1), 'longdrive.audio': '{"sfx":0.4,"music":0,"muted":true}' });
  const s = open();
  const d = s.data;
  check('migration v1 → v2: no load error, reports the old version', !s.loadError && s.migratedFrom === 1, String(s.loadError));
  check('migration keeps best score, runs, near misses, combo', d.best === 4321 && d.stats.runs === 37 && d.stats.nearMisses === 40 && d.stats.bestCombo === 6);
  check('migration keeps career score and Ghost storage (3)', d.career.score === 52000 && d.career.ghostCapacity === 3 && d.career.lastRunId === 'abc-123');
  check('migration: the starter coupe is owned and selected, in its white paint', d.garage.owned.coupe === true && d.garage.selected === 'coupe' && d.garage.paint.coupe === 'white');
  check('migration: no other car is granted for free', Object.entries(d.garage.owned).filter(([k, v]) => v && k !== 'coupe').length === 0);
  const est = 52000 - 40 * GARAGE.migrateBonusPerNearMiss;
  check('migration: past runs credited with an estimated distance (score − near-miss bonuses)', d.career.distance === est && d.career.distanceEstimated === true, `${d.career.distance} m`);
  check('migration: the untouched v1 original is kept under .v1', m.get(KEY + '.v1') === JSON.stringify(V1));
  check('migration: sound settings (separate key) untouched', m.get('longdrive.audio') === '{"sfx":0.4,"music":0,"muted":true}');
  const fresh = s.unlockByDistance();
  check('credited distance unlocks what it reaches (52 km → Veloce at 20 km)', fresh.join() === 'veloce' && d.garage.owned.veloce, fresh.join());
  // reopening: no second migration, .v1 not overwritten
  const s2 = open();
  check('second launch: already v2, nothing migrated again, progress identical', s2.migratedFrom === null && s2.data.career.distance === est && s2.data.garage.owned.veloce);
}

// ---------- 2. Corrupt / unreadable save: original preserved ----------
{
  const m = shim({ [KEY]: '{"version":1,"best":99' }); // truncated JSON
  const s = open();
  check('unreadable save: reported, defaults used for this session', !!s.loadError && s.data.best === 0, s.loadError);
  check('unreadable save: original copied to .unreadable before anything is written', m.get(KEY + '.unreadable') === '{"version":1,"best":99');
  s.recordRun(100, { runId: 'r1', distance: 100 });
  check('…and the copy survives later saves', m.get(KEY + '.unreadable') === '{"version":1,"best":99');
}
{
  // main corrupt, backup good → restored from backup (with migration)
  shim({ [KEY]: 'garbage', [KEY + '.bak']: JSON.stringify(V1) });
  const s = open();
  check('corrupt main + good backup → restored from backup and migrated', s.restoredFromBackup && s.data.best === 4321 && s.data.garage.owned.coupe);
}

// ---------- 3. New player ----------
{
  shim();
  const s = open();
  const d = s.data;
  check('new player: only the starter owned, 0 km, nothing estimated', d.garage.owned.coupe && !d.garage.owned.veloce && d.career.distance === 0 && !d.career.distanceEstimated);
  check('opening the game grants nothing', s.unlockByDistance().length === 0);
  check('locked car cannot be selected', s.selectCar('veloce') === false && d.garage.selected === 'coupe');
  check('locked car cannot be painted', s.setPaint('veloce', 'black') === false);
  check('unknown paint refused', s.setPaint('coupe', 'neon-pink') === false && d.garage.paint.coupe === 'white');
  // cumulative distance across runs; never reset
  s.recordRun(2500, { runId: 'a', distance: 2400 });
  s.recordRun(1800, { runId: 'b', distance: 1750 });
  s.recordRun(1800, { runId: 'b', distance: 1750 }); // duplicate callback
  check('distance accumulates over finished runs (duplicates ignored)', d.career.distance === 4150, `${d.career.distance}`);
  // thresholds
  const need = GARAGE.cars.map((c) => c.unlockKm);
  check('thresholds rise steeply (0 < … < final)', need.every((v, i) => i === 0 || v > need[i - 1]) && need[0] === 0, need.join(' / '));
  d.career.distance = need[1] * 1000 - 1;
  check('1 m short of the threshold → still locked', s.unlockByDistance().length === 0);
  s.recordRun(10, { runId: 'c', distance: 5 });
  const got = s.unlockByDistance(); // what the game does after every finished run
  check('crossing the threshold in a run → unlocked once', got.join() === 'veloce' && d.garage.owned.veloce && s.unlockByDistance().length === 0, got.join());
  check('owned car can be selected and painted', s.selectCar('veloce') && s.setPaint('veloce', 'midnight') && d.garage.selected === 'veloce');
  // reload: persisted
  const s2 = open();
  check('selection, paint, unlocks and distance persist across sessions', s2.data.garage.selected === 'veloce' && s2.data.garage.paint.veloce === 'midnight' && s2.data.garage.owned.veloce && s2.data.career.distance === d.career.distance);
  // a run that ends never resets the collection or distance
  const before = s2.data.career.distance;
  s2.recordRun(0, { runId: 'crash-at-start', distance: 0 });
  check('a crash at the start (0 m) changes nothing', s2.data.career.distance === before && s2.data.garage.owned.veloce);
  // complete the collection
  s2.data.career.distance = need.at(-1) * 1000;
  const all = s2.unlockByDistance();
  check('enough distance unlocks the rest of the collection', all.join() === 'furia,atlas,kestrel' && Object.values(s2.data.garage.owned).every(Boolean), all.join());
}

// ---------- 4. Tampering / bad values are clamped ----------
{
  const bad = { ...V1, version: 2, career: { ...V1.career, distance: -50 },
    garage: { selected: 'kestrel', owned: { coupe: false, veloce: false }, paint: { coupe: 'lava' } } };
  shim({ [KEY]: JSON.stringify(bad) });
  const s = open();
  check('bad values clamped: distance ≥ 0, starter always owned, selection only of owned cars, paint valid',
    s.data.career.distance === 0 && s.data.garage.owned.coupe && s.data.garage.selected === 'coupe' && s.data.garage.paint.coupe === 'white');
}
{
  // backup has an unlock the main copy lost → unlocks never go backwards
  const main = { ...V1, version: 2, career: { ...V1.career, distance: 1000 }, garage: { selected: 'coupe', owned: { coupe: true }, paint: {} } };
  const bak = { ...V1, version: 2, career: { ...V1.career, distance: 30000 }, garage: { selected: 'veloce', owned: { coupe: true, veloce: true }, paint: {} } };
  shim({ [KEY]: JSON.stringify(main), [KEY + '.bak']: JSON.stringify(bak) });
  const s = open();
  check('main + backup: distance and unlocks take the higher of the two', s.data.career.distance === 30000 && s.data.garage.owned.veloce);
}

const bad = results.filter((r) => !r).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
