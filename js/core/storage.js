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
    },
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
function migrate(saved /* , fromVersion */) {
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
  data.best = Math.max(0, Math.floor(data.best) || 0);
  return data;
}

export function createStorage({ key, schemaVersion, maxGhostCapacity = 3 }) {
  const available = probe();
  let data = defaults(schemaVersion);
  let loadError = null;

  const backupKey = key + '.bak';
  let restoredFromBackup = false;

  if (available) {
    let main = null;
    let backup = null;
    try {
      main = parseSave(localStorage.getItem(key), schemaVersion);
    } catch (err) {
      loadError = String(err && err.message ? err.message : err);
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
