// LongDrive — save data (local-first, crash-resistant).
//
// Everything is stored ON THE DEVICE. There is no cloud save yet, and the
// game never says there is.
//
// Layers (each write goes to all of them; a load uses the best valid copy):
//   1. localStorage  `<key>`        main copy — synchronous, so it is already
//                    `<key>.bak`    on disk the moment a run is recorded,
//                                   even if the battery dies a second later
//   2. IndexedDB     `longdrive`    the last GENERATIONS saves, each a
//                                   separate record written in a transaction
//   3. Untouchable   `<key>.v1/.v2` the original from before a migration
//      copies        `<key>.unreadable`  a save that could not be read
//                    `<key>.before-restore`  progress replaced by a restore
//
// Integrity: every copy carries a checksum of its own text. A copy whose
// checksum does not match (an interrupted or damaged write) is ignored —
// never loaded, never used to overwrite a good copy. Copies from before
// checksums existed (v0.5.0 and older) are accepted as they are.
// Values that can only grow (best, career, distance, unlocks, runs …) take
// the HIGHEST across all valid copies, so progress never goes backwards.
// Progress is never silently reset: if nothing can be read, the original is
// parked under `.unreadable` and the player is told (with what to do).
//
// "Saved" is only reported after a write has been read back and verified.
//
// Schema history: 1 (v0.2–0.3) → 2 (v0.4, distance + garage) → 3 (v0.5.1,
// player identity + records) → 4 (Stage 4, earned paints). Older saves are migrated in memory; the
// untouched original is kept under `<key>.v<n>` before the first write.

const GENERATIONS = 6;
const DB_NAME = 'longdrive';
const DB_STORE = 'saves';
const PREF_KEYS = ['longdrive.audio', 'longdrive.music']; // saved with each generation and in exports

let GARAGE_DEF = null; // { cars: [{ id, paint }], paints: {…} } — set by createStorage

function garageDefaults() {
  const owned = {}, paint = {}, paints = {};
  for (const [id, p] of Object.entries(GARAGE_DEF ? GARAGE_DEF.paints : {})) paints[id] = !p.unlockKm; // only the 0 km paint (white)
  for (const c of GARAGE_DEF ? GARAGE_DEF.cars : []) {
    owned[c.id] = c.unlockKm === 0;
    paint[c.id] = paints[c.paint] ? c.paint : firstPaint(paints);
  }
  const first = GARAGE_DEF ? GARAGE_DEF.cars[0].id : 'coupe';
  return { selected: first, owned, paint, paints };
}
function firstPaint(paints) {
  const ids = Object.keys(GARAGE_DEF ? GARAGE_DEF.paints : {});
  return ids.find((id) => paints[id]) || ids[0] || 'white';
}

function defaults(schemaVersion) {
  return {
    version: schemaVersion,
    best: 0,
    settings: {
      sound: true,
      haptics: true,     // vibration where the device supports it (Settings → Vibration)
    },
    stats: {
      runs: 0,           // finished runs (a crash ends a run)
      nearMisses: 0,
      bestCombo: 0,
      abandoned: 0,      // runs left from the pause menu (not counted as finished)
    },
    records: {
      bestDistance: 0,   // longest single run, metres
      bestNearMisses: 0, // most near misses in one run
    },
    career: {
      score: 0,          // total score across all finished runs
      ghostCapacity: 1,  // permanently unlocked Ghost STORAGE (max charges held)
      lastRunId: '',     // id of the last recorded run (duplicate guard)
      lastLeftId: '',    // id of the last abandoned run credited (duplicate guard)
      distance: 0,       // metres driven (finished + abandoned runs) — garage unlocks
      distanceEstimated: false, // true if older runs were credited by estimate (migration)
      openRun: '',       // checkpoint of a run in progress: "<runId>|<metres>" (cleared when the run ends)
    },
    garage: garageDefaults(),
    player: {
      id: '',            // random id made on this device
      handle: '',        // as typed, e.g. Night_Rider
      norm: '',          // for uniqueness (lower-case, no separators)
      status: 'none',    // none | local (this device only) | pending (to be checked online) | verified (reserved online)
      token: '',         // this device's sign-in for the online registry (renames, cloud copy); never uploaded
      since: 0,          // when the current handle was confirmed
      previous: '',      // last handle before a change
    },
    ledger: {},          // per-phone shares of the running totals (see syncLedger)
    meta: {
      rev: 0,            // +1 on every save — lets a future cloud sync tell which copy is newer
      savedAt: 0,        // time of the last save (ms)
    },
  };
}

// ---- integrity -----------------------------------------------------------
/** FNV-1a 32-bit — enough to detect a torn or damaged write (not security). */
export function checksum(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
const SUM_TAIL = /,"_sum":"([0-9a-f]{8})"\}$/;
/** data → text with its checksum appended as the last field. */
function seal(data) {
  const json = JSON.stringify(data);
  return json.slice(0, -1) + `,"_sum":"${checksum(json)}"}`;
}
/** text → the JSON body, or throws if the checksum is present and wrong. */
function unseal(raw) {
  const m = SUM_TAIL.exec(raw);
  if (!m) return raw; // written before checksums existed
  const body = raw.slice(0, m.index) + '}';
  if (checksum(body) !== m[1]) throw new Error('checksum mismatch (damaged or interrupted write)');
  return body;
}

function parseSave(raw, schemaVersion) {
  if (!raw) return null;
  let saved = JSON.parse(unseal(raw)); // throws on corrupt JSON or a bad checksum
  if (!isPlainObject(saved)) throw new Error('save is not an object');
  // v0.2.3 called the ability "Phase": carry its unlocked storage over.
  if (isPlainObject(saved.career) && typeof saved.career.phaseCapacity === 'number' && !('ghostCapacity' in saved.career)) {
    saved.career.ghostCapacity = saved.career.phaseCapacity;
  }
  if (saved.version !== schemaVersion) saved = migrate(saved, saved.version);
  const data = mergeInto(defaults(schemaVersion), saved);
  data.ledger = cleanLedger(saved.ledger);
  data.version = schemaVersion;
  return data;
}

// ---- per-phone shares of the running totals --------------------------------
// Distance, score, runs, near misses and left runs are TOTALS that several
// phones add to. Taking the larger of two totals would lose whatever one
// phone added while it was offline, so each save also keeps, per phone, how
// much that phone contributed ("ledger"). A phone's own share only ever
// grows, so two copies combine exactly: per phone take the larger share,
// then add the shares up. (A grow-only counter, as used for syncing counts.)
const ADDITIVE = [['career', 'distance'], ['career', 'score'], ['stats', 'runs'], ['stats', 'nearMisses'], ['stats', 'abandoned']];
const LEDGER_KEYS = ADDITIVE.map(([g, k]) => g + '.' + k);
function cleanLedger(l) {
  const out = {};
  if (!isPlainObject(l)) return out;
  for (const [dev, e] of Object.entries(l)) {
    if (!/^[A-Za-z0-9-]{4,64}$/.test(dev) || !isPlainObject(e)) continue;
    const row = {};
    for (const k of LEDGER_KEYS) row[k] = Math.max(0, Math.floor(Number(e[k])) || 0);
    out[dev] = row;
  }
  return out;
}
let DEVICE = '';
/** This phone's id for the ledger: random, kept outside the save (a copied or restored save must not carry it to another phone). */
export function deviceId() {
  if (DEVICE) return DEVICE;
  try { DEVICE = localStorage.getItem('longdrive.device') || ''; } catch (_) {}
  if (!/^[A-Za-z0-9-]{4,64}$/.test(DEVICE)) {
    const b = new Uint8Array(12);
    try { crypto.getRandomValues(b); } catch (_) { for (let i = 0; i < b.length; i++) b[i] = (Math.random() * 256) | 0; }
    DEVICE = 'd-' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem('longdrive.device', DEVICE); } catch (_) {}
  }
  return DEVICE;
}
/** Record this phone's share: total minus what the other phones have added. */
function syncLedger(d) {
  const me = deviceId();
  const others = Object.fromEntries(LEDGER_KEYS.map((k) => [k, 0]));
  for (const [dev, e] of Object.entries(d.ledger)) if (dev !== me) for (const k of LEDGER_KEYS) others[k] += e[k];
  const mine = {};
  for (const [g, k] of ADDITIVE) {
    const key = g + '.' + k;
    mine[key] = Math.max(0, d[g][k] - others[key]);
    d[g][k] = others[key] + mine[key]; // total = sum of shares, always
  }
  d.ledger[me] = mine;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Copy values from `saved` onto `base`, keeping base's shape and types.
function mergeInto(base, saved) {
  if (!isPlainObject(saved)) return base;
  for (const key of Object.keys(base)) {
    if (!(key in saved)) continue;
    const b = base[key];
    const s = saved[key];
    if (isPlainObject(b)) mergeInto(b, s);
    else if (typeof s === typeof b && !(typeof s === 'number' && !Number.isFinite(s))) base[key] = s;
  }
  return base;
}

// Upgrade older save formats here when the schema changes.
function migrate(saved, fromVersion) {
  const from = Number.isFinite(fromVersion) ? fromVersion : 1;
  if (from < 2) {
    // v1 → v2: keep everything; add distance + garage. The starter coupe —
    // the car every v1 player already drives — is owned and selected.
    const career = isPlainObject(saved.career) ? saved.career : (saved.career = {});
    const stats = isPlainObject(saved.stats) ? saved.stats : {};
    if (!Number.isFinite(career.distance)) {
      const score = Number.isFinite(career.score) ? career.score : 0;
      const nm = Number.isFinite(stats.nearMisses) ? stats.nearMisses : 0;
      const per = GARAGE_DEF ? GARAGE_DEF.migrateBonusPerNearMiss : 150;
      career.distance = Math.max(0, Math.floor(score - nm * per));
      career.distanceEstimated = career.distance > 0;
    }
    if (!isPlainObject(saved.garage)) saved.garage = garageDefaults();
  }
  // v2 → v3: adds `player` and `records` (filled from defaults); nothing changes meaning.
  if (from < 4 && isPlainObject(saved.garage) && GARAGE_DEF) {
    // v3 → v4: paints become earned. Every colour a player is already
    // WEARING stays unlocked (their choices are kept); the rest unlock by
    // career distance like for everyone (done right after loading).
    const g = saved.garage;
    if (!isPlainObject(g.paints)) {
      g.paints = {};
      for (const [id, p] of Object.entries(GARAGE_DEF.paints)) if (!p.unlockKm) g.paints[id] = true;
      const owned = isPlainObject(g.owned) ? g.owned : {};
      const worn = isPlainObject(g.paint) ? g.paint : {};
      for (const c of GARAGE_DEF.cars) {
        if ((owned[c.id] || c.unlockKm === 0) && worn[c.id] in GARAGE_DEF.paints) g.paints[worn[c.id]] = true;
      }
      g.paintsGrandfathered = true;
    }
  }
  return saved;
}

/** Combine two valid saves: everything that only grows takes the higher value. */
function mergeBest(a, b) {
  if (!b) return a;
  const la = a.ledger || {}, lb = b.ledger || {};
  if (Object.keys(la).length && Object.keys(lb).length) {
    // both copies know who added what: per phone the larger share, then the sum
    const merged = cleanLedger(la);
    for (const [dev, e] of Object.entries(cleanLedger(lb))) {
      merged[dev] = merged[dev] ? Object.fromEntries(LEDGER_KEYS.map((k) => [k, Math.max(merged[dev][k], e[k])])) : e;
    }
    a.ledger = merged;
    for (const [g, k] of ADDITIVE) {
      const key = g + '.' + k;
      a[g][k] = Object.values(merged).reduce((s, e) => s + e[key], 0);
    }
    b = JSON.parse(JSON.stringify(b));
    for (const [g, k] of ADDITIVE) b[g][k] = a[g][k]; // so the max() rules below leave the sums alone
  }
  a.best = Math.max(a.best, b.best);
  if (b.career.score > a.career.score) {
    a.career.score = b.career.score;
    a.career.lastRunId = b.career.lastRunId;
  }
  a.career.ghostCapacity = Math.max(a.career.ghostCapacity, b.career.ghostCapacity);
  a.career.distance = Math.max(a.career.distance, b.career.distance);
  if (!a.career.openRun && b.career.openRun && b.career.openRun.split('|')[0] !== a.career.lastRunId && b.career.openRun.split('|')[0] !== a.career.lastLeftId) a.career.openRun = b.career.openRun;
  a.meta.rev = Math.max(a.meta.rev, b.meta.rev);
  for (const k of Object.keys(a.stats)) if (typeof a.stats[k] === 'number') a.stats[k] = Math.max(a.stats[k], b.stats[k] || 0);
  for (const k of Object.keys(a.records)) a.records[k] = Math.max(a.records[k], b.records[k] || 0);
  for (const id of Object.keys(a.garage.owned)) if (b.garage.owned[id]) a.garage.owned[id] = true; // unlocks never go backwards
  for (const id of Object.keys(a.garage.paints)) if (b.garage.paints[id]) a.garage.paints[id] = true;
  if (!a.player.handle && b.player.handle) a.player = { ...b.player }; // never lose a confirmed identity
  return a;
}
/** A single number for "how much progress is in this save" (used to pick the best copy). */
function progressOf(d) {
  return d.career.distance + d.career.score + d.stats.runs * 1000 + d.best;
}

function probe() {
  try {
    const k = '__longdrive_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return true;
  } catch (_) {
    return false;
  }
}

// Clamp values that come from disk (tampering, old versions, bugs).
function validate(data, maxGhostCapacity) {
  const c = data.career;
  c.ghostCapacity = Math.max(1, Math.min(maxGhostCapacity, Math.floor(c.ghostCapacity) || 1));
  c.score = Math.max(0, Math.floor(c.score) || 0);
  c.distance = Math.max(0, Math.floor(c.distance) || 0);
  data.best = Math.max(0, Math.floor(data.best) || 0);
  if (!['none', 'local', 'pending', 'verified'].includes(data.player.status)) data.player.status = data.player.handle ? 'local' : 'none';
  if (!data.player.handle) data.player.status = 'none';
  if (GARAGE_DEF) {
    const g = data.garage;
    const first = GARAGE_DEF.cars[0].id;
    g.owned[first] = true; // the starter can never be lost
    for (const [id, p] of Object.entries(GARAGE_DEF.paints)) if (!p.unlockKm) g.paints[id] = true; // the starting paint
    for (const car of GARAGE_DEF.cars) {
      // a car can only wear an unlocked paint
      if (!(g.paint[car.id] in GARAGE_DEF.paints) || !g.paints[g.paint[car.id]]) g.paint[car.id] = g.paints[car.paint] ? car.paint : firstPaint(g.paints);
    }
    if (!g.owned[g.selected]) g.selected = first;
  }
  return data;
}

// ---- IndexedDB (async; every failure is caught and only lowers redundancy)
function idbOpen() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) return reject(new Error('no IndexedDB'));
    let req;
    try { req = indexedDB.open(DB_NAME, 1); } catch (e) { return reject(e); }
    req.onupgradeneeded = () => { req.result.createObjectStore(DB_STORE, { keyPath: 'gen' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}
const txDone = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error || new Error('transaction failed'));
  tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
});
const reqP = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

function readPrefs() {
  const out = {};
  for (const k of PREF_KEYS) {
    try { const v = localStorage.getItem(k); if (v !== null) out[k] = v; } catch (_) {}
  }
  return out;
}

export function createStorage({ key, schemaVersion, maxGhostCapacity = 3, garage = null }) {
  GARAGE_DEF = garage;
  const available = probe();
  let data = defaults(schemaVersion);
  let loadError = null;
  let migratedFrom = null;
  let restoredFrom = null; // null | 'backup' | 'history'
  let lastNewPaints = [];
  const restoredPrefs = []; // settings keys brought back from the history
  const backupKey = key + '.bak';
  const listeners = new Set();
  const status = { state: 'idle', lastSaved: 0, lastError: '', failures: 0, idb: 'opening', generations: 0, verifiedWrites: 0 };
  const emit = (state, extra = {}) => {
    Object.assign(status, { state }, extra);
    for (const fn of listeners) { try { fn(status.state, status); } catch (_) {} }
  };

  if (available) {
    let main = null;
    let backup = null;
    let rawMain = null;
    try {
      rawMain = localStorage.getItem(key);
      if (rawMain) {
        const v = JSON.parse(unseal(rawMain)).version;
        if (v !== schemaVersion) {
          migratedFrom = Number.isFinite(v) ? v : 1;
          // Keep the original, untouched, before anything is written.
          const keep = `${key}.v${migratedFrom}`;
          if (localStorage.getItem(keep) === null) localStorage.setItem(keep, rawMain);
        }
      }
      main = parseSave(rawMain, schemaVersion);
      if (main) syncLedger(main); // this phone's own copy: any total not yet in the ledger is this phone's
    } catch (err) {
      loadError = String(err && err.message ? err.message : err);
      // Never overwrite a save we could not read: park the original first.
      try {
        if (rawMain && localStorage.getItem(key + '.unreadable') === null) localStorage.setItem(key + '.unreadable', rawMain);
      } catch (_) { /* storage full: the main key is left as it was until the next save */ }
    }
    try {
      backup = parseSave(localStorage.getItem(backupKey), schemaVersion);
      if (backup) syncLedger(backup);
    } catch (_) { /* ignore a bad backup */ }

    if (main) {
      data = mergeBest(main, backup);
    } else if (backup) {
      data = backup; // main copy missing or corrupt → restore from backup
      restoredFrom = 'backup';
    }
    // corrupt/missing both → defaults for now; the IndexedDB history is checked next
    validate(data, maxGhostCapacity);
  }

  // ---- writing --------------------------------------------------------------
  let gen = 0;          // last IndexedDB generation number
  let dbp = null;       // Promise<IDBDatabase>
  let pendingIdb = null;
  let lsFailedOnce = false;

  /** Synchronous part: main + backup in localStorage, each read back. */
  function writeLocal(text) {
    if (!available) return false;
    try {
      localStorage.setItem(key, text);
      if (localStorage.getItem(key) !== text) throw new Error('read-back mismatch');
      localStorage.setItem(backupKey, text); // only after the main copy is known good
      return true;
    } catch (e) {
      status.lastError = String(e && e.message ? e.message : e);
      lsFailedOnce = true;
      return false;
    }
  }
  /** Asynchronous part: a new IndexedDB generation, read back, old ones pruned. */
  async function writeHistory(text) {
    const db = await dbp;
    const rec = { gen: ++gen, at: Date.now(), text, sum: checksum(text), prefs: readPrefs() };
    const tx = db.transaction(DB_STORE, 'readwrite');
    const st = tx.objectStore(DB_STORE);
    st.put(rec);
    const keys = await reqP(st.getAllKeys());
    for (const k of keys) if (k <= rec.gen - GENERATIONS) st.delete(k);
    await txDone(tx);
    const back = await reqP(db.transaction(DB_STORE).objectStore(DB_STORE).get(rec.gen));
    if (!back || back.sum !== rec.sum || back.text !== text) throw new Error('history read-back mismatch');
    status.generations = Math.min(GENERATIONS, keys.filter((k) => k > rec.gen - GENERATIONS).length + (keys.includes(rec.gen) ? 0 : 1));
    return true;
  }

  /**
   * Save now. Returns true if the synchronous copy is safely on disk.
   * Listeners hear 'saving' then 'saved' (only after a verified write) or
   * 'failed' (no copy could be written).
   */
  let seq = 0;
  function save() {
    const mine = ++seq;
    syncLedger(data);
    data.meta.rev += 1;
    data.meta.savedAt = Date.now();
    emit('saving');
    const text = seal(data);
    const localOk = writeLocal(text);
    const finish = (idbOk) => {
      if (mine !== seq) return; // a newer save is in flight: report that one, not this
      if (localOk || idbOk) {
        status.verifiedWrites++;
        emit('saved', { lastSaved: Date.now(), failures: 0 });
      } else {
        emit('failed', { failures: status.failures + 1 });
      }
    };
    if (!dbp) { finish(false); return localOk; }
    // chain so generations are written in order
    pendingIdb = (pendingIdb || Promise.resolve()).then(() => writeHistory(text)).then(
      () => { status.idb = 'ok'; finish(true); },
      (e) => { status.idb = 'failed: ' + (e && e.message ? e.message : e); finish(false); },
    );
    return localOk;
  }

  // ---- startup: open the history and recover anything better than localStorage
  const ready = (async () => {
    try {
      dbp = idbOpen();
      const db = await dbp;
      const all = await reqP(db.transaction(DB_STORE).objectStore(DB_STORE).getAll());
      gen = all.reduce((m, r) => Math.max(m, r.gen || 0), 0);
      status.generations = all.length;
      status.idb = 'ok';
      let bestCopy = null;
      let prefsFrom = null;
      for (const r of all.sort((x, y) => y.gen - x.gen)) {
        try {
          if (r.sum !== checksum(r.text)) continue;          // torn record: skip
          const d = parseSave(r.text, schemaVersion);
          if (d) syncLedger(d);
          if (!bestCopy || progressOf(d) > progressOf(bestCopy)) bestCopy = d;
          if (!prefsFrom && r.prefs && Object.keys(r.prefs).length) prefsFrom = r.prefs; // newest valid settings
        } catch (_) { /* skip damaged generation */ }
      }
      // Sound / music settings lost with the quick copies come back too.
      if (prefsFrom && available) {
        for (const k of PREF_KEYS) {
          try {
            if (localStorage.getItem(k) === null && typeof prefsFrom[k] === 'string') { localStorage.setItem(k, prefsFrom[k]); restoredPrefs.push(k); }
          } catch (_) {}
        }
      }
      if (bestCopy) {
        const before = progressOf(data);
        const hadNothing = !data.player.handle && before === 0;
        if (hadNothing) {
          data = bestCopy;
          if (loadError || restoredFrom || !localStorage.getItem(key)) restoredFrom = 'history';
        } else {
          data = mergeBest(data, bestCopy);
        }
        validate(data, maxGhostCapacity);
        if (progressOf(data) > before || hadNothing) {
          if (!restoredFrom && progressOf(data) > before) restoredFrom = 'history';
          save(); // write the recovered state back to every layer
        }
      }
    } catch (e) {
      dbp = null; // no IndexedDB (private mode, very old browser): localStorage only
      status.idb = 'unavailable: ' + (e && e.message ? e.message : e);
    }
  })();

  return {
    get available() { return available; },
    get loadError() { return loadError; },
    /** 'backup' | 'history' | null — where progress was recovered from this launch. */
    get restoredFrom() { return restoredFrom; },
    get restoredFromBackup() { return !!restoredFrom; },
    /** Settings keys (sound, music) restored from the save history this launch. */
    get restoredPrefs() { return restoredPrefs.slice(); },
    /** Schema version the save was migrated from this launch (null if none). */
    get migratedFrom() { return migratedFrom; },
    /** Read-only view for display. Change data through the methods below. */
    get data() { return data; },
    /** Resolves once the save history has been checked (≤ a moment; never rejects). */
    ready,
    status,
    /** fn(state, status) for 'saving' | 'saved' | 'failed'. Returns an unsubscribe function. */
    onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Resolves when every write started so far has finished (tests, export). */
    flush() { return (pendingIdb || Promise.resolve()).then(() => status.state); },
    save,

    /**
     * Records a finished run once. Returns { isBest, duplicate }.
     * `extra.runId` (unique per run) stops the same run counting twice.
     */
    recordRun(score, extra) {
      if (extra && extra.runId && extra.runId === data.career.lastRunId) {
        return { isBest: false, duplicate: true };
      }
      data.stats.runs += 1;
      data.career.openRun = '';
      if (Number.isFinite(score) && score > 0) data.career.score += Math.floor(score);
      if (extra && extra.runId) data.career.lastRunId = String(extra.runId);
      if (extra) {
        if (Number.isFinite(extra.distance) && extra.distance > 0) {
          data.career.distance += Math.floor(extra.distance);
          data.records.bestDistance = Math.max(data.records.bestDistance, Math.floor(extra.distance));
        }
        if (Number.isFinite(extra.nearMisses)) {
          data.stats.nearMisses += extra.nearMisses;
          data.records.bestNearMisses = Math.max(data.records.bestNearMisses, extra.nearMisses);
        }
        if (Number.isFinite(extra.bestCombo) && extra.bestCombo > data.stats.bestCombo) data.stats.bestCombo = extra.bestCombo;
      }
      const isBest = Number.isFinite(score) && score > data.best;
      if (isBest) data.best = Math.floor(score);
      save();
      return { isBest, duplicate: false };
    },

    /**
     * A run left from the pause menu (Back to Menu / Restart): the distance
     * driven still counts towards the garage, but it is NOT a finished run —
     * no score, no best, no run count. Once per run id.
     */
    recordAbandoned(extra) {
      if (!extra || !extra.runId || extra.runId === data.career.lastLeftId || extra.runId === data.career.lastRunId) return false;
      data.career.lastLeftId = String(extra.runId);
      data.career.openRun = '';
      data.stats.abandoned += 1;
      if (Number.isFinite(extra.distance) && extra.distance > 0) data.career.distance += Math.floor(extra.distance);
      save();
      return true;
    },

    /**
     * Checkpoint a run in progress (called every few seconds of driving and
     * whenever the app goes to the background). If the phone closes the game
     * before the run ends, its distance is credited next launch — never its
     * score, and never twice.
     */
    checkpointRun(runId, distance) {
      if (!runId || runId === data.career.lastRunId || runId === data.career.lastLeftId) return false;
      const next = `${runId}|${Math.max(0, Math.floor(distance) || 0)}`;
      if (next === data.career.openRun) return true;
      data.career.openRun = next;
      return save();
    },
    /** Next launch: credit an interrupted run's distance. Returns metres credited (0 if none). */
    settleInterruptedRun() {
      const open = data.career.openRun;
      if (!open) return 0;
      const [id, m] = open.split('|');
      data.career.openRun = '';
      if (!id || id === data.career.lastRunId || id === data.career.lastLeftId) { save(); return 0; }
      const metres = Math.max(0, Math.floor(Number(m)) || 0);
      data.career.lastLeftId = id;
      data.stats.abandoned += 1;
      data.career.distance += metres;
      save();
      return metres;
    },

    /** Raises the unlocked Ghost capacity (never lowers it). Returns true if it changed. */
    raiseGhostCapacity(n, max) {
      const next = Math.min(max, Math.max(data.career.ghostCapacity, Math.floor(n)));
      if (next === data.career.ghostCapacity) return false;
      data.career.ghostCapacity = next;
      save();
      return true;
    },

    // ---- Garage ----
    /**
     * Unlocks every car AND paint whose career-distance milestone is met.
     * Returns the newly unlocked car ids; newly unlocked paints are in
     * `lastNewPaints` (until the next call). Unlocks are permanent.
     */
    unlockByDistance() {
      if (!GARAGE_DEF) return [];
      const g = data.garage;
      const fresh = [];
      const freshPaints = [];
      for (const [id, p] of Object.entries(GARAGE_DEF.paints)) {
        if (!g.paints[id] && data.career.distance >= (p.unlockKm || 0) * 1000) {
          g.paints[id] = true;
          freshPaints.push(id);
        }
      }
      for (const car of GARAGE_DEF.cars) {
        if (!g.owned[car.id] && data.career.distance >= car.unlockKm * 1000) {
          g.owned[car.id] = true;
          // a new car arrives in its factory colour if that paint is earned, otherwise white
          g.paint[car.id] = g.paints[car.paint] ? car.paint : firstPaint(g.paints);
          fresh.push(car.id);
        }
      }
      lastNewPaints = freshPaints;
      if (fresh.length || freshPaints.length) save();
      return fresh;
    },
    /** Paint ids unlocked by the last unlockByDistance() call. */
    get lastNewPaints() { return lastNewPaints.slice(); },
    paintUnlocked(id) { return !!data.garage.paints[id]; },
    /** Selects an OWNED car. Returns false for a locked or unknown car. */
    selectCar(id) {
      if (!data.garage.owned[id]) return false;
      data.garage.selected = id;
      save();
      return true;
    },
    /** Sets the paint of an owned car. */
    setPaint(id, paint) {
      if (!data.garage.owned[id] || !GARAGE_DEF || !(paint in GARAGE_DEF.paints) || !data.garage.paints[paint]) return false;
      data.garage.paint[id] = paint;
      save();
      return true;
    },

    // ---- Player identity ----
    /** Stores the player's identity (fields of `player`). Saved immediately. */
    setPlayer(p) {
      const cur = data.player;
      const next = { ...cur, ...p };
      if (p.handle && cur.handle && p.handle !== cur.handle) next.previous = cur.handle;
      data.player = mergeInto(defaults(schemaVersion).player, next);
      validate(data, maxGhostCapacity);
      return save();
    },

    setSetting(name, value) {
      if (!(name in data.settings)) return false;
      if (typeof value !== typeof data.settings[name]) return false;
      data.settings[name] = value;
      return save();
    },

    // ---- Export / restore (Settings → Progress) ----
    /** Everything needed to rebuild this player's progress on any device. */
    exportBundle() {
      const text = seal(data);
      return {
        app: 'LongDrive', kind: 'progress', format: 1, exportedAt: new Date().toISOString(),
        handle: data.player.handle, save: text, sum: checksum(text), prefs: readPrefs(),
      };
    },
    /**
     * Restore from an exported file. Never merges silently: the file replaces
     * this device's progress, and the current progress is first kept under
     * `<key>.before-restore` (and in the save history). Returns { ok, message }.
     */
    importBundle(obj) {
      try {
        if (typeof obj === 'string') obj = JSON.parse(obj);
        if (!isPlainObject(obj) || obj.app !== 'LongDrive' || obj.kind !== 'progress' || typeof obj.save !== 'string') {
          return { ok: false, message: 'That file isn’t a LongDrive progress file.' };
        }
        if (obj.sum !== checksum(obj.save)) return { ok: false, message: 'That file is damaged — progress was not changed.' };
        const incoming = parseSave(obj.save, schemaVersion); // also verifies the inner checksum
        validate(incoming, maxGhostCapacity);
        if (available) {
          try { localStorage.setItem(key + '.before-restore', seal(data)); } catch (_) { return { ok: false, message: 'Storage is full — progress was not changed.' }; }
        }
        data = incoming;
        if (isPlainObject(obj.prefs)) {
          for (const k of PREF_KEYS) if (typeof obj.prefs[k] === 'string') { try { localStorage.setItem(k, obj.prefs[k]); } catch (_) {} }
        }
        const ok = save();
        return ok || dbp ? { ok: true, message: 'Progress restored.' } : { ok: false, message: 'Unable to save the restored progress.' };
      } catch (e) {
        return { ok: false, message: 'That file couldn’t be read — progress was not changed.' };
      }
    },

    // ---- Cloud copy (online registry; js/core/cloud.js) ----
    /** "How far along" — the server never lets a copy with less replace one with more. */
    progress() { return progressOf(data); },
    /** The save as uploaded: this device's sign-in token is left out (a PIN is never stored at all). */
    cloudBundle() {
      const copy = JSON.parse(JSON.stringify(data));
      copy.player.token = '';
      const text = seal(copy);
      return JSON.stringify({ app: 'LongDrive', kind: 'progress', format: 1, handle: data.player.handle, save: text, sum: checksum(text), prefs: readPrefs() });
    },
    /**
     * Combine the cloud copy with this device's progress. Nothing earned is
     * ever lost: distances, records, cars and paints take the best of both;
     * choices (car, paint, settings) come from whichever copy was saved last.
     * This device's sign-in (player id, token) is kept unless keepPlayer is false.
     * → { ok, changed, fresh }   (fresh: this device had no progress of its own)
     */
    mergeCloud(bundleText, { keepPlayer = true } = {}) {
      try {
        const obj = typeof bundleText === 'string' ? JSON.parse(bundleText) : bundleText;
        if (!isPlainObject(obj) || obj.app !== 'LongDrive' || typeof obj.save !== 'string' || obj.sum !== checksum(obj.save)) return { ok: false, changed: false };
        const remote = parseSave(obj.save, schemaVersion);
        validate(remote, maxGhostCapacity);
        const before = seal(data);
        syncLedger(data); // this phone's latest additions are recorded before combining
        const local = JSON.parse(JSON.stringify(data));
        const fresh = progressOf(local) === 0;
        const remoteNewer = fresh || (remote.meta.savedAt || 0) > (local.meta.savedAt || 0);
        const merged = remoteNewer ? mergeBest(remote, local) : mergeBest(local, remote);
        if (keepPlayer && local.player.handle) merged.player = local.player;
        validate(merged, maxGhostCapacity);
        data = merged;
        if (fresh && isPlainObject(obj.prefs)) {
          for (const k of PREF_KEYS) if (typeof obj.prefs[k] === 'string') { try { localStorage.setItem(k, obj.prefs[k]); } catch (_) {} }
        }
        const changed = seal(data) !== before;
        if (changed) save();
        return { ok: true, changed, fresh };
      } catch (_) {
        return { ok: false, changed: false };
      }
    },

    /** Wipes saved progress (debugging only; never called by the game). */
    reset() {
      data = defaults(schemaVersion);
      if (available) {
        try { localStorage.removeItem(key); localStorage.removeItem(backupKey); } catch (_) { /* ignore */ }
      }
    },
  };
}

/**
 * Ask the browser not to auto-delete our data (Safari may otherwise clear
 * website storage after 7 days of browser use without a visit; Home Screen
 * apps are exempt). Resolves to true/false, or null if unsupported.
 */
export async function requestPersistence() {
  // Firefox shows a permission pop-up for this; not worth interrupting
  // players for, since Firefox does not auto-expire storage like Safari.
  if (/Firefox\//.test(navigator.userAgent)) return null;
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (_) { /* ignore */ }
  return null;
}
