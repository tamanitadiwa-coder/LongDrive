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
  };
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

export function createStorage({ key, schemaVersion }) {
  const available = probe();
  let data = defaults(schemaVersion);
  let loadError = null;

  if (available) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        let saved = JSON.parse(raw);
        if (isPlainObject(saved) && saved.version !== schemaVersion) {
          saved = migrate(saved, saved.version);
        }
        data = mergeInto(defaults(schemaVersion), saved);
        data.version = schemaVersion;
      }
    } catch (err) {
      loadError = String(err && err.message ? err.message : err);
      data = defaults(schemaVersion); // corrupt save → start clean, don't crash
    }
  }

  function save() {
    if (!available) return false;
    try {
      localStorage.setItem(key, JSON.stringify(data));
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
    /** Read-only view for display. Change data through the methods below. */
    get data() {
      return data;
    },

    /** Records a finished run. Returns true if it is a new personal best. */
    recordRun(score, extra) {
      data.stats.runs += 1;
      if (extra) {
        if (Number.isFinite(extra.nearMisses)) data.stats.nearMisses += extra.nearMisses;
        if (Number.isFinite(extra.bestCombo) && extra.bestCombo > data.stats.bestCombo) data.stats.bestCombo = extra.bestCombo;
      }
      const isBest = Number.isFinite(score) && score > data.best;
      if (isBest) data.best = Math.floor(score);
      save();
      return isBest;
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
        try { localStorage.removeItem(key); } catch (_) { /* ignore */ }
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
