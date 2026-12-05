// LongDrive — cloud copy of progress (online registry, backend/handles).
//
// Why: iPhone Safari deletes a website's stored data when the site has not
// been opened for about 7 days of Safari use, and nothing a web page does can
// stop that. So once a player's name is reserved online, their progress is
// also kept on the server, tied to that name:
//   • after saves (at most once a minute), at game over and when the app is
//     hidden, the save is uploaded
//   • at start-up the cloud copy is fetched and merged (nothing earned is lost)
//   • on a phone that lost everything, the player signs in with name + PIN
//     (welcome screen → "I've played before") and gets it all back
// Only real server answers count: nothing here ever says "saved online"
// unless the server accepted the copy.

export function createCloud({ storage, identity, cfg, fetchImpl }) {
  const api = String(cfg.handleApi || '').replace(/\/+$/, '');
  const timeoutMs = cfg.timeoutMs || 8000;
  const minGapMs = cfg.syncGapMs || 60000;
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const st = { state: 'off', lastSync: 0, lastError: '', pushes: 0, pulls: 0, rev: 0 };
  const listeners = new Set();
  const notify = () => { for (const fn of listeners) { try { fn(st); } catch (_) {} } };
  const set = (state, extra = {}) => { Object.assign(st, { state }, extra); notify(); };
  let timer = 0, inFlight = null, dirty = false, lastPush = 0;
  // the local save revision the server last accepted: anything newer on this
  // phone is "not online yet" (what the status lines show)
  let uploadedRev = -1;

  const me = () => storage.data.player;
  // The server copy's revision this phone last merged. An upload is only
  // accepted if it matches, so a phone that was offline (or lost its data)
  // always takes in the newer server copy before replacing it. Kept outside
  // the save so recording it doesn't trigger another save; if it's lost it
  // reads 0, which only means "merge the server copy first" — the safe side.
  const revKey = () => `longdrive.cloudRev.${me().id}`;
  const getRev = () => { try { return Number(localStorage.getItem(revKey())) || 0; } catch (_) { return 0; } };
  const setRev = (n) => { try { localStorage.setItem(revKey(), String(n)); } catch (_) {} };
  const signedIn = () => !!api && me().status === 'verified' && !!me().token && !!me().id;

  async function call(path, body, keepalive = false) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = setTimeout(() => ctl && ctl.abort(), timeoutMs);
    try {
      const r = await doFetch(api + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        signal: ctl ? ctl.signal : undefined, cache: 'no-store', keepalive,
      });
      let j = null;
      try { j = await r.json(); } catch (_) {}
      return { status: r.status, body: j || {} };
    } finally { clearTimeout(t); }
  }

  // the server no longer accepts this phone's sign-in: forget it, so Settings
  // offers "Sign in with name + PIN" (progress on this phone is untouched)
  function signedOut() { storage.setPlayer({ token: '' }); set('auth', { lastError: 'signed out' }); }

  /** Upload this device's progress. Resolves to 'ok' | 'merged' | 'auth' | 'later' | 'off'. */
  async function push({ keepalive = false } = {}) {
    if (!signedIn()) return 'off';
    if (!online()) { dirty = true; set('offline'); return 'later'; }
    if (inFlight) { dirty = true; return inFlight; }
    const job = (async () => {
      await null; // never finish synchronously (inFlight must be set first)
      dirty = false;
      set('syncing');
      try {
        let result = 'ok', r = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          var sentRev = storage.data.meta.rev;
          const bundle = storage.cloudBundle();
          r = await call('/v1/save', { playerId: me().id, token: me().token, bundle, progress: storage.progress(), baseRev: getRev() },
            keepalive && attempt === 0 && bundle.length < 60000);
          if (r.status !== 409) break;
          // the server copy is newer (another phone, or this one before it lost its
          // data): take everything it has, then upload the combination
          if (r.body.bundle) storage.mergeCloud(r.body.bundle);
          setRev(r.body.rev || 0);
          result = 'merged';
        }
        if (r.status === 200) { setRev(r.body.rev); uploadedRev = sentRev; lastPush = Date.now(); st.pushes++; set('synced', { lastSync: Date.now(), rev: r.body.rev, lastError: '' }); return result; }
        if (r.status === 403) { signedOut(); return 'auth'; }
        dirty = true; set('error', { lastError: 'http ' + r.status }); return 'later';
      } catch (e) {
        dirty = true; set('error', { lastError: String(e && e.message || e) }); return 'later';
      } finally { if (inFlight === job) inFlight = null; notify(); } // listeners see the finished upload (pending false)
    })();
    inFlight = job;
    return job;
  }

  /** Fetch the cloud copy and merge it in. → { result, changed } */
  async function pull() {
    if (!signedIn() || !online()) return { result: 'off', changed: false };
    set('syncing');
    try {
      const r = await call('/v1/load', { playerId: me().id, token: me().token });
      if (r.status === 403) { signedOut(); return { result: 'auth', changed: false }; }
      if (r.status !== 200) { set('error', { lastError: 'http ' + r.status }); return { result: 'later', changed: false }; }
      st.pulls++;
      let changed = false;
      if (r.body.bundle) changed = storage.mergeCloud(r.body.bundle).changed;
      setRev(r.body.rev || 0);
      // the server's spelling of the name wins (renamed on another phone)
      if (r.body.handle && r.body.handle !== me().handle) { storage.setPlayer({ handle: r.body.handle, norm: r.body.norm }); changed = true; }
      set('synced', { lastSync: Date.now(), rev: r.body.rev || 0 });
      // this device may hold more than the server: upload the combination
      if (!r.body.bundle || changed || storage.progress() > 0) await push();
      return { result: 'ok', changed };
    } catch (e) {
      set('error', { lastError: String(e && e.message || e) });
      return { result: 'later', changed: false };
    }
  }

  /** Called after each local save: upload soon, at most once per minGapMs. */
  let dueAt = 0;
  function schedule(now = false) {
    if (!signedIn()) return;
    dirty = true;
    // "now" (game over): a moment's delay so the run's last saves go in the same upload
    const wait = now ? 1200 : Math.max(2000, minGapMs - (Date.now() - lastPush));
    const at = Date.now() + wait;
    if (dueAt && dueAt > Date.now() && dueAt <= at) return; // an upload is already due sooner: never postpone it
    clearTimeout(timer);
    dueAt = at;
    timer = setTimeout(() => { dueAt = 0; if (dirty) push(); }, wait);
  }

  storage.onStatus((s) => { if (s === 'saved') schedule(); });
  if (typeof document !== 'undefined') {
    // leaving the app: send what we have (keepalive lets it finish after the page hides)
    const flush = () => { if (dirty && signedIn()) { clearTimeout(timer); dueAt = 0; push({ keepalive: true }); } };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', () => { if (dirty) schedule(true); });
  }

  return {
    get enabled() { return !!api; },
    get signedIn() { return signedIn(); },
    get status() { return st; },
    get rev() { return getRev(); },
    /** Something on this phone hasn't reached the server yet. */
    get pending() { return !!inFlight || (signedIn() && storage.data.meta.rev !== uploadedRev); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    push, pull, schedule,
    /** Upload right away (game over, after signing in). */
    now() { return signedIn() ? push() : Promise.resolve('off'); },
  };
}
