// Save data + Garage progression (Node, no browser — localStorage layer only;
// the IndexedDB history is tested in the browser by tests/test_saves.py): migration from v1,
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
  check('second launch: already current, nothing migrated again, progress identical', s2.migratedFrom === null && s2.data.career.distance === est && s2.data.garage.owned.veloce);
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
  check('owned car can be selected and painted with an EARNED paint (20 km: Midnight Black yes, Midnight Blue at 70 km no)', s.selectCar('veloce') && !s.setPaint('veloce', 'midnight') && s.setPaint('veloce', 'black') && d.garage.selected === 'veloce');
  // reload: persisted
  const s2 = open();
  check('selection, paint, unlocks and distance persist across sessions', s2.data.garage.selected === 'veloce' && s2.data.garage.paint.veloce === 'black' && s2.data.garage.owned.veloce && s2.data.career.distance === d.career.distance);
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

// ---------- 5. v0.5.1: integrity, identity, records, abandoned runs, export/restore ----------
import { checksum } from '../js/core/storage.js';
{
  // a real v0.5.0 (schema 2) save, as on players' phones today
  const V2 = { ...V1, version: 2, career: { ...V1.career, distance: 64000, distanceEstimated: true },
    garage: { selected: 'veloce', owned: { coupe: true, veloce: true }, paint: { coupe: 'white', veloce: 'midnight' } } };
  const m = shim({ [KEY]: JSON.stringify(V2), [KEY + '.bak']: JSON.stringify(V2) });
  const s = open();
  check('v2 → v3: everything kept (best, distance, unlocks, selection, paint)', !s.loadError && s.migratedFrom === 2 && s.data.best === 4321
    && s.data.career.distance === 64000 && s.data.garage.owned.veloce && s.data.garage.selected === 'veloce' && s.data.garage.paint.veloce === 'midnight');
  check('v2 → v3: no identity yet (the game will ask for a handle), records start at 0', s.data.player.status === 'none' && s.data.player.handle === '' && s.data.records.bestDistance === 0);
  check('v2 → v3: untouched v2 original kept under .v2', m.get(KEY + '.v2') === JSON.stringify(V2));
  s.setPlayer({ id: 'dev-1234567890abcdef', handle: 'Night_Rider', norm: 'nightrider', status: 'local', since: 1 });
  const raw = m.get(KEY);
  check('saved text carries a checksum of itself', /,"_sum":"[0-9a-f]{8}"\}$/.test(raw) && checksum(raw.replace(/,"_sum":"[0-9a-f]{8}"\}$/, '}')) === raw.slice(-10, -2));
  check('backup copy identical to the main copy', m.get(KEY + '.bak') === raw);
  const s2 = open();
  check('identity persists across launches (attached to the same save)', s2.data.player.handle === 'Night_Rider' && s2.data.player.status === 'local' && s2.data.career.distance === 64000);
  // damaged main copy (bit flipped inside, JSON still valid) → ignored, backup used
  m.set(KEY, raw.replace('"best":4321', '"best":9999'));
  const s3 = open();
  check('a damaged copy (checksum mismatch) is never loaded; the good backup is', s3.data.best === 4321 && s3.restoredFromBackup && !!s3.loadError, s3.loadError);
  check('…and the damaged text is parked, not destroyed', m.get(KEY + '.unreadable').includes('"best":9999'));
  // interrupted write: text cut off half way
  m.set(KEY, raw.slice(0, raw.length >> 1));
  const s4 = open();
  check('interrupted write (half a file) → backup restores everything', s4.data.player.handle === 'Night_Rider' && s4.data.best === 4321);
  // records + abandoned runs
  s4.recordRun(500, { runId: 'r-a', distance: 1200, nearMisses: 7, bestCombo: 3 });
  s4.recordRun(300, { runId: 'r-b', distance: 800, nearMisses: 2 });
  check('personal records: longest run and most near misses', s4.data.records.bestDistance === 1200 && s4.data.records.bestNearMisses === 7);
  const runs0 = s4.data.stats.runs, best0 = s4.data.best, score0 = s4.data.career.score, dist0 = s4.data.career.distance;
  check('left run: distance counts, but not as a finished run (no run, score or best)', s4.recordAbandoned({ runId: 'left-1', distance: 950 })
    && s4.data.career.distance === dist0 + 950 && s4.data.stats.runs === runs0 && s4.data.best === best0 && s4.data.career.score === score0 && s4.data.stats.abandoned === 1);
  check('…credited once only', !s4.recordAbandoned({ runId: 'left-1', distance: 950 }) && s4.data.career.distance === dist0 + 950);
  // export → wipe → restore on a "new phone"
  m.set('longdrive.audio', '{"sfx":0.4,"music":0,"muted":true}');
  const file = JSON.stringify(s4.exportBundle());
  const m2 = shim();
  const fresh = open();
  check('new device starts empty', fresh.data.best === 0 && !fresh.data.player.handle);
  const res = fresh.importBundle(file);
  check('restore from an exported file brings back identity, records and progress', res.ok && fresh.data.player.handle === 'Night_Rider' && fresh.data.best === 4321
    && fresh.data.career.distance === dist0 + 950 && fresh.data.garage.owned.veloce && fresh.data.records.bestDistance === 1200, res.message);
  check('…restored sound settings too', m2.get('longdrive.audio') === '{"sfx":0.4,"music":0,"muted":true}');
  check('…and the progress it replaced is kept under .before-restore', !!m2.get(KEY + '.before-restore'));
  check('…survives a relaunch', open().data.player.handle === 'Night_Rider');
  const tampered = JSON.parse(file); tampered.save = tampered.save.replace('"best":4321', '"best":99999');
  const r2 = fresh.importBundle(JSON.stringify(tampered));
  check('a damaged or edited file is refused and changes nothing', !r2.ok && fresh.data.best === 4321, r2.message);
  check('a file that is not LongDrive progress is refused', !fresh.importBundle('{"hello":1}').ok && !fresh.importBundle('not json').ok);
  // storage failure: full / blocked storage
  const real = globalThis.localStorage.setItem;
  const states = [];
  fresh.onStatus((st) => states.push(st));
  globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  const okNow = fresh.recordRun(10, { runId: 'r-full', distance: 10 });
  await fresh.flush();
  check('storage full: the save reports failure (never "saved")', okNow && states.at(-1) === 'failed' && !states.includes('saved'), states.join(','));
  check('…and the previous good copy on disk is untouched', open.length >= 0 && JSON.parse(m2.get(KEY).replace(/,"_sum":"[0-9a-f]{8}"\}$/, '}')).best === 4321);
  globalThis.localStorage.setItem = real;
  states.length = 0;
  fresh.recordRun(10, { runId: 'r-ok', distance: 10 });
  await fresh.flush();
  check('storage back: next save verified → "saved"', states.at(-1) === 'saved', states.join(','));
}

// ---------- 7. Stage 4: earned paints ----------
{
  const m = shim();
  const s = open();
  const P = s.data.garage.paints;
  check('new player: Arrow in Arctic White, the only unlocked paint', s.data.garage.selected === 'coupe' && s.data.garage.paint.coupe === 'white'
    && Object.entries(P).filter(([, v]) => v).map(([k]) => k).join() === 'white');
  check('a locked paint can’t be applied', !s.setPaint('coupe', 'glacier') && s.data.garage.paint.coupe === 'white');
  s.recordRun(100, { runId: 'p-1', distance: 4999 }); s.unlockByDistance();
  check('4.999 km: still white only', !s.paintUnlocked('glacier'));
  s.recordRun(100, { runId: 'p-2', distance: 6000 }); s.unlockByDistance();
  check('5 km → Ice Blue, 10 km → Racing Red (both earned by one long run), reported as new', s.paintUnlocked('glacier') && s.paintUnlocked('red') && s.lastNewPaints.join() === 'glacier,red');
  check('…and can be applied', s.setPaint('coupe', 'glacier') && s.data.garage.paint.coupe === 'glacier');
  s.recordRun(100, { runId: 'p-3', distance: 9500 }); const cars = s.unlockByDistance();
  check('20 km: Veloce unlocks wearing its factory Racing Red; Midnight Black (15 km) unlocked too', cars.join() === 'veloce' && s.data.garage.paint.veloce === 'red' && s.paintUnlocked('black') && !s.paintUnlocked('graphite'));
  s.recordRun(100, { runId: 'p-4', distance: 1 }); // a crash with nothing new
  check('crashes never remove unlocked paints; nothing new reported', s.unlockByDistance().length === 0 && s.lastNewPaints.length === 0 && s.paintUnlocked('red'));
  check('paints persist across sessions', open().data.garage.paints.glacier === true && open().data.garage.paint.coupe === 'glacier');
  void m;
}
{
  // a v0.5.x player (schema 3) wearing Volt on the Arrow and Midnight on the Veloce, 30 km driven
  const V3 = { version: 3, best: 900, stats: { runs: 9, nearMisses: 3, bestCombo: 2, abandoned: 0 }, records: { bestDistance: 4000, bestNearMisses: 2 },
    career: { score: 32000, ghostCapacity: 3, lastRunId: 'z', lastLeftId: '', distance: 30000, distanceEstimated: false },
    garage: { selected: 'veloce', owned: { coupe: true, veloce: true }, paint: { coupe: 'volt', veloce: 'midnight' } },
    player: { id: 'x-1234567890abcdef', handle: 'Old_Hand', norm: 'oldhand', status: 'local', token: '', since: 1, previous: '' } };
  const m = shim({ [KEY]: JSON.stringify(V3) });
  const s = open();
  check('v0.5.x save → paints: the colours already worn stay (Neon Lime, Midnight Blue) and stay applied', s.migratedFrom === 3
    && s.data.garage.paint.coupe === 'volt' && s.data.garage.paint.veloce === 'midnight' && s.paintUnlocked('volt') && s.paintUnlocked('midnight'));
  s.unlockByDistance();
  check('…the rest unlock by career distance (30 km: up to Silver, not Electric Violet or Gold)', s.paintUnlocked('silver') && s.paintUnlocked('graphite') && !s.paintUnlocked('violet') && !s.paintUnlocked('gold'));
  check('…everything else kept (driver, best, Ghost storage, cars, selection); original kept under .v3', s.data.player.handle === 'Old_Hand' && s.data.best === 900
    && s.data.career.ghostCapacity === 3 && s.data.garage.selected === 'veloce' && m.get(KEY + '.v3') === JSON.stringify(V3));
}

// ---------- 6. Stage 2: run checkpoints, revision counter ----------
{
  const m = shim();
  const s = open();
  const rev0 = s.data.meta.rev;
  s.recordRun(100, { runId: 'r-1', distance: 500 });
  check('every save bumps the revision and time (for a future cloud sync)', s.data.meta.rev > rev0 && s.data.meta.savedAt > 0);
  const d0 = s.data.career.distance;
  check('checkpoint of a run in progress is saved', s.checkpointRun('r-2', 1234) && open().data.career.openRun === 'r-2|1234');
  s.checkpointRun('r-2', 2100);
  // the phone closes the game here — next launch:
  const s2 = open();
  const got = s2.settleInterruptedRun();
  check('next launch: interrupted run’s distance credited (not a finished run, no score)', got === 2100 && s2.data.career.distance === d0 + 2100
    && s2.data.stats.runs === 1 && s2.data.stats.abandoned === 1 && s2.data.career.openRun === '');
  check('…only once', open().settleInterruptedRun() === 0 && open().data.career.distance === d0 + 2100);
  const s3 = open();
  s3.checkpointRun('r-3', 900);
  s3.recordRun(50, { runId: 'r-3', distance: 950 });
  check('a run that finished normally clears its checkpoint (no double credit)', open().settleInterruptedRun() === 0 && open().data.career.distance === d0 + 2100 + 950);
  check('a checkpoint for an already-recorded run is refused', !open().checkpointRun('r-3', 5000));
  void m;
}

const bad = results.filter((r) => !r).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
