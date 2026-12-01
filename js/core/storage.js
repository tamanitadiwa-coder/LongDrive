// LongDrive — local save data.
//
// Everything is stored on the device in one localStorage entry as small,
// versioned JSON. No accounts, no server.
//  • If storage is unavailable (e.g. blocked), the game keeps working with
//    an in-memory copy — records simply won't survive a reload.
//  • Saved data is merged onto the defaults, so adding new fields later
//    never breaks older saves. `migrate()` handles real format changes.
//  • Only write at meaningful moments (run ends, setting changes) —
//    never every frame.
//  • A backup copy is written alongside the main save. If the main copy is
//    ever missing or corrupt, the backup restores it; values that can only
//    grow (best score, career score, unlocked Ghost capacity) take the
//    higher of the two, so progress can't silently go backwards.
//  • Each run is recorded at most once (by its run id), so reloads or a
//    repeated callback can never add the same score twice.
//  • Schema 2 (Stage 2.5) adds cumulative distance and the garage. Older
//    saves are migrated in memory; the untouched original is kept under
//    `<key>.v1` before the first write. A save that cannot be read or
//    migrated is copied to `<key>.unreadable` and never overwritten.

let GARAGE_DEF = null; // { cars: [{ id, paint }], paints: {…} } — set by createStorage

function garageDefaults() {
  const owned = {}, paint = {};
  for (const c of GARAGE_DEF ? GARAGE_DEF.cars : []) {
    owned[c.id] = c.unlockKm === 0;
    paint[c.id] = c.paint;
  }
  const first = GARAGE_DEF ? GARAGE_DEF.cars[0].id : 'coupe';
  return { selected: first, owned, paint };
}

function defaults(schemaVersion) {
  return {
    version: schemaVersion,
    best: 0,
    settings: {
      sound: true,
    },
    stats: {
      runs: 0,
      nearMisses: 0,
      bestCombo: 0,
    },
    career: {
      score: 0,          // total score across all finished runs
      ghostCapacity: 1,  // permanently unlocked Ghost STORAGE (max charges held)
      lastRunId: '',     // id of the last recorded run (duplicate guard)
      distance: 0,       // metres driven across all finished runs (garage unlocks)
      distanceEstimated: false, // true if older runs were credited by estimate (migration)
    },
    garage: garageDefaults(),
  };
}

function parseSave(raw, schemaVersion) {
  if (!raw) return null;
  let saved = JSON.parse(raw); // throws on corrupt JSON
  if (!isPlainObject(saved)) throw new Error('save is not an object');
  // v0.2.3 called the ability "Phase": carry its unlocked storage over.
  if (isPlainObject(saved.career) && typeof saved.career.phaseCapacity === 'number' && !('ghostCapacity' in saved.career)) {
    saved.career.ghostCapacity = saved.career.phaseCapacity;
  }
  if (saved.version !== schemaVersion) saved = migrate(saved, saved.version);
  const data = mergeInto(defaults(schemaVersion), saved);
  data.version = schemaVersion;
  return data;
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
  return saved;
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
  if (GARAGE_DEF) {
    const g = data.garage;
    const first = GARAGE_DEF.cars[0].id;
    g.owned[first] = true; // the starter can never be lost
    for (const car of GARAGE_DEF.cars) {
      if (!(g.paint[car.id] in GARAGE_DEF.paints)) g.paint[car.id] = car.paint;
    }
    if (!g.owned[g.selected]) g.selected = first;
  }
  return data;
}

export function createStorage({ key, schemaVersion, maxGhostCapacity = 3, garage = null }) {
  GARAGE_DEF = garage;
  const available = probe();
  let data = defaults(schemaVersion);
  let loadError = null;
  let migratedFrom = null;

  const backupKey = key + '.bak';
  let restoredFromBackup = false;

  if (available) {
    let main = null;
    let backup = null;
    let rawMain = null;
    try {
      rawMain = localStorage.getItem(key);
      if (rawMain) {
        const v = JSON.parse(rawMain).version;
        if (v !== schemaVersion) {
          migratedFrom = Number.isFinite(v) ? v : 1;
          // Keep the original, untouched, before anything is written.
          const keep = `${key}.v${migratedFrom}`;
          if (localStorage.getItem(keep) === null) localStorage.setItem(keep, rawMain);
        }
      }
      main = parseSave(rawMain, schemaVersion);
    } catch (err) {
      loadError = String(err && err.message ? err.message : err);
      // Never overwrite a save we could not read: park the original first.
      try {
        if (rawMain && localStorage.getItem(key + '.unreadable') === null) localStorage.setItem(key + '.unreadable', rawMain);
      } catch (_) { /* storage full: the main key is left as it was until the next save */ }
    }
    try {
      backup = parseSave(localStorage.getItem(backupKey), schemaVersion);
    } catch (_) { /* ignore a bad backup */ }

    if (main) {
      data = main;
      if (backup) {
        // Monotonic values: never go backwards.
        data.best = Math.max(data.best, backup.best);
        if (backup.career.score > data.career.score) {
          data.career.score = backup.career.score;
          data.career.lastRunId = backup.career.lastRunId;
        }
        data.career.ghostCapacity = Math.max(data.career.ghostCapacity, backup.career.ghostCapacity);
        data.stats.runs = Math.max(data.stats.runs, backup.stats.runs);
        data.career.distance = Math.max(data.career.distance, backup.career.distance);
        for (const id of Object.keys(data.garage.owned)) {
          if (backup.garage.owned[id]) data.garage.owned[id] = true; // unlocks never go backwards
        }
      }
    } else if (backup) {
      data = backup; // main copy missing or corrupt → restore from backup
      restoredFromBackup = true;
    }
    // corrupt/missing both → defaults (never crash)
    validate(data, maxGhostCapacity);
  }

  function save() {
    if (!available) return false;
    try {
      const json = JSON.stringify(data);
      localStorage.setItem(key, json);
      localStorage.setItem(backupKey, json);
      return true;
    } catch (_) {
      return false; // quota or private mode — fail quietly
    }
  }

  return {
    get available() {
      return available;
    },
    get loadError() {
      return loadError;
    },
    get restoredFromBackup() {
      return restoredFromBackup;
    },
    /** Schema version the save was migrated from this launch (null if none). */
    get migratedFrom() {
      return migratedFrom;
    },
    /** Read-only view for display. Change data through the methods below. */
    get data() {
      return data;
    },

    /**
     * Records a finished run once. Returns { isBest, duplicate }.
     * `extra.runId` (unique per run) stops the same run counting twice.
     */
    recordRun(score, extra) {
      if (extra && extra.runId && extra.runId === data.career.lastRunId) {
        return { isBest: false, duplicate: true };
      }
      data.stats.runs += 1;
      if (Number.isFinite(score) && score > 0) data.career.score += Math.floor(score);
      if (extra && extra.runId) data.career.lastRunId = String(extra.runId);
      if (extra) {
        if (Number.isFinite(extra.distance) && extra.distance > 0) data.career.distance += Math.floor(extra.distance);
        if (Number.isFinite(extra.nearMisses)) data.stats.nearMisses += extra.nearMisses;
        if (Number.isFinite(extra.bestCombo) && extra.bestCombo > data.stats.bestCombo) data.stats.bestCombo = extra.bestCombo;
      }
      const isBest = Number.isFinite(score) && score > data.best;
      if (isBest) data.best = Math.floor(score);
      save();
      return { isBest, duplicate: false };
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
    /** Unlocks every car whose distance threshold is met. Returns the newly unlocked ids. */
    unlockByDistance() {
      if (!GARAGE_DEF) return [];
      const fresh = [];
      for (const car of GARAGE_DEF.cars) {
        if (!data.garage.owned[car.id] && data.career.distance >= car.unlockKm * 1000) {
          data.garage.owned[car.id] = true;
          fresh.push(car.id);
        }
      }
      if (fresh.length) save();
      return fresh;
    },
    /** Selects an OWNED car. Returns false for a locked or unknown car. */
    selectCar(id) {
      if (!data.garage.owned[id]) return false;
      data.garage.selected = id;
      save();
      return true;
    },
    /** Sets the paint of an owned car. */
    setPaint(id, paint) {
      if (!data.garage.owned[id] || !GARAGE_DEF || !(paint in GARAGE_DEF.paints)) return false;
      data.garage.paint[id] = paint;
      save();
      return true;
    },

    setSetting(name, value) {
      if (!(name in data.settings)) return false;
      if (typeof value !== typeof data.settings[name]) return false;
      data.settings[name] = value;
      return save();
    },

    /** Wipes saved progress (for a future settings option / debugging). */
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
