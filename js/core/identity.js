// LongDrive — player identity (handle).
//
// The handle lives in the save (storage `player`), so it travels with the
// player's progress, backups, exports and migrations.
//
// Uniqueness is only ever claimed when a SERVER has accepted the name:
//   status 'verified'  the online registry (backend/handles) reserved it
//   status 'pending'   chosen while the registry couldn't be reached; it is
//                      registered automatically when the game is next online
//   status 'local'     no online registry is set up yet — the name is kept on
//                      this device and the game says so plainly
// The game never says a name is available or reserved when it could not
// actually ask the server.
//
// With the online registry, a name is protected by a 4-digit PIN. The PIN is
// only typed when claiming a name and when signing in on a phone that has no
// sign-in (new phone, or Safari deleted the website's data): restore().

import { validateHandle, normalizeHandle, validatePin, HANDLE_MIN, HANDLE_MAX, PIN_LENGTH } from './handle-rules.js';

export { validateHandle, normalizeHandle, validatePin, HANDLE_MIN, HANDLE_MAX, PIN_LENGTH };

const ADJ = ['Night', 'Midnight', 'Silver', 'Ice', 'Neon', 'Ghost', 'Apex', 'Rapid', 'Coastal', 'Dark', 'Swift', 'Velvet', 'Chrome', 'Lunar', 'Atlas'];
const NOUN = ['Rider', 'Driver', 'Racer', 'Runner', 'Drift', 'Comet', 'Falcon', 'Fox', 'Wolf', 'Lane', 'Pilot', 'Arrow', 'Kestrel', 'Viper', 'Storm'];

function randomId() {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (_) {}
  const b = new Uint8Array(16);
  (crypto.getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => { b[i] = (Math.random() * 256) | 0; }));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

export function createIdentity({ storage, cfg, fetchImpl }) {
  const api = String(cfg.handleApi || '').replace(/\/+$/, '');
  const timeoutMs = cfg.timeoutMs || 8000;
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) { try { fn(me()); } catch (_) {} } };

  const me = () => storage.data.player;
  function ensureId() {
    if (!me().id) storage.setPlayer({ id: randomId() });
    return me().id;
  }

  async function call(method, path, body) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctl && ctl.abort(), timeoutMs);
    try {
      const r = await doFetch(api + path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl ? ctl.signal : undefined,
        cache: 'no-store',
      });
      let j = null;
      try { j = await r.json(); } catch (_) {}
      return { status: r.status, body: j || {} };
    } finally {
      clearTimeout(timer);
    }
  }
  const NET = { ok: false, code: 'network', message: 'Couldn’t reach the name check. Check your connection and try again.' };

  const api_ = {
    /** True once a registry address is configured (CONFIG.online.handleApi). */
    get online() { return !!api; },
    get player() { return me(); },
    get needsHandle() { return !me().handle; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    /** A readable name the player can take as-is (handy with a controller). */
    suggest() {
      const pick = (a) => a[(Math.random() * a.length) | 0];
      for (let i = 0; i < 20; i++) {
        const h = pick(ADJ) + pick(NOUN) + (Math.random() < 0.7 ? String(10 + ((Math.random() * 90) | 0)) : '');
        if (validateHandle(h).ok && h.length <= HANDLE_MAX) return h;
      }
      return 'Driver' + (100 + ((Math.random() * 900) | 0));
    },

    /**
     * Is this name free? → { ok, available: true|false|null, message }
     * available is null when it could not be checked (no registry, offline,
     * network error) — never "true" by default.
     */
    async check(raw) {
      const v = validateHandle(raw);
      if (!v.ok) return { ok: false, available: false, code: v.code, message: v.message };
      if (normalizeHandle(raw) === me().norm && me().status === 'verified') return { ok: true, available: true, message: 'This is your name.' };
      if (!api) return { ok: true, available: null, code: 'local', message: '' };
      if (!online()) return { ok: true, available: null, code: 'offline', message: 'Offline — the name can’t be checked right now.' };
      try {
        const r = await call('GET', `/v1/handles/${encodeURIComponent(v.handle)}`);
        if (r.status === 200) return r.body.available ? { ok: true, available: true, message: 'Available' } : { ok: true, available: false, code: 'taken', message: 'Taken — try another.' };
        if (r.status === 400) return { ok: false, available: false, code: r.body.error, message: r.body.message || 'Not a valid name.' };
        return { ok: true, available: null, ...NET };
      } catch (_) {
        return { ok: true, available: null, ...NET };
      }
    },

    /**
     * Register a first handle. → { ok, status, code?, message }
     *   ok + 'verified'  reserved online
     *   ok + 'local'     no registry configured: kept on this device
     *   !ok + 'taken'    pick another
     *   !ok + 'network'  couldn't reach the registry: nothing saved; the screen
     *                    may offer keepPending() to continue on this device
     */
    async register(raw, pinRaw) {
      const v = validateHandle(raw);
      if (!v.ok) return { ok: false, code: v.code, message: v.message };
      let pin = '';
      if (api) {
        const p = validatePin(pinRaw);
        if (!p.ok) return { ok: false, code: p.code, message: p.message };
        pin = p.pin;
      }
      const id = ensureId();
      if (!api) {
        storage.setPlayer({ handle: v.handle, norm: v.norm, status: 'local', token: '', since: Date.now() });
        changed();
        return { ok: true, status: 'local', message: 'Saved on this device.' };
      }
      if (!online()) return { ok: false, code: 'offline', message: 'You’re offline — the name can’t be reserved right now.' };
      try {
        let r = await call('POST', '/v1/handles', { handle: v.handle, playerId: id, pin });
        if (r.status === 409 && r.body.error === 'player_exists' && !me().token) {
          // this device's id is registered but its key was lost (e.g. storage cleared): start a fresh id
          storage.setPlayer({ id: randomId() });
          r = await call('POST', '/v1/handles', { handle: v.handle, playerId: me().id, pin });
        }
        if (r.status === 201 && r.body.token) {
          storage.setPlayer({ handle: r.body.handle, norm: r.body.norm, status: 'verified', token: r.body.token, pendingPin: '', since: Date.now() });
          changed();
          return { ok: true, status: 'verified', message: 'Name reserved.' };
        }
        if (r.status === 409 && r.body.error === 'taken') return { ok: false, code: 'taken', message: 'Taken — try another.' };
        if (r.status === 400) return { ok: false, code: r.body.error || 'invalid', message: r.body.message || 'Not a valid name.' };
        return NET;
      } catch (_) {
        return NET;
      }
    },

    /** After a network failure: keep the name on this device; it is registered when online. */
    keepPending(raw, pinRaw = '') {
      const v = validateHandle(raw);
      if (!v.ok) return { ok: false, code: v.code, message: v.message };
      const p = validatePin(pinRaw);
      if (api && !p.ok && !me().pendingPin) return { ok: false, code: p.code, message: p.message };
      ensureId();
      storage.setPlayer({ handle: v.handle, norm: v.norm, status: api ? 'pending' : 'local', token: '', pendingPin: api ? (p.ok ? p.pin : me().pendingPin) : '', since: Date.now() });
      changed();
      return { ok: true, status: me().status, message: 'Saved on this device — it will be checked online later.' };
    },

    /**
     * Change the handle (Settings). Progress and the player id stay the same.
     * A reserved name changes on the server first (the old one is released
     * only when the new one is accepted); without a connection it is refused.
     */
    async rename(raw) {
      const v = validateHandle(raw);
      if (!v.ok) return { ok: false, code: v.code, message: v.message };
      if (v.handle === me().handle) return { ok: true, status: me().status, message: 'No change.' };
      if (me().status === 'verified' && api) {
        if (!online()) return { ok: false, code: 'offline', message: 'Changing a reserved name needs a connection.' };
        try {
          const r = await call('POST', '/v1/handles/rename', { handle: v.handle, playerId: me().id, token: me().token });
          if (r.status === 200) {
            storage.setPlayer({ handle: r.body.handle, norm: r.body.norm, status: 'verified', since: Date.now() });
            changed();
            return { ok: true, status: 'verified', message: 'Name changed.' };
          }
          if (r.status === 409) return { ok: false, code: 'taken', message: 'Taken — try another.' };
          if (r.status === 400) return { ok: false, code: r.body.error || 'invalid', message: r.body.message || 'Not a valid name.' };
          if (r.status === 403 || r.status === 404) return { ok: false, code: 'auth', message: 'This name couldn’t be changed from this device.' };
          return NET;
        } catch (_) {
          return NET;
        }
      }
      // not reserved online yet: same path as a first registration
      if (me().status === 'pending' || me().status === 'local') {
        if (api && online() && me().pendingPin) {
          const r = await api_.register(v.handle, me().pendingPin);
          if (r.ok || r.code !== 'network') return r;
        }
        if (api && !me().pendingPin) return { ok: false, code: 'pin_needed', message: 'Choose a PIN to reserve your name.' };
        return api_.keepPending(v.handle);
      }
      return api_.register(v.handle);
    },

    /**
     * Sign in on this phone with a name + PIN reserved earlier (new phone, or
     * Safari deleted the website's data). Brings the online copy of progress
     * back and combines it with anything on this phone.
     * → { ok, message } · { ok: false, code: 'pin' (triesLeft) | 'locked' (retryAfterSec) | 'unknown' | 'network' | 'offline' | … }
     */
    async restore(raw, pinRaw) {
      if (!api) return { ok: false, code: 'off', message: 'Signing in isn’t available yet.' };
      const v = validateHandle(raw);
      if (!v.ok) return { ok: false, code: v.code, message: 'Enter the driver name you used before.' };
      const pin = String(pinRaw == null ? '' : pinRaw).trim();
      if (!/^\d{4}$/.test(pin)) return { ok: false, code: 'pin_length', message: 'Enter your 4-digit PIN.' };
      if (!online()) return { ok: false, code: 'offline', message: 'You’re offline — signing in needs a connection.' };
      try {
        const r = await call('POST', '/v1/restore', { handle: v.handle, pin });
        if (r.status === 200 && r.body.token) {
          let merged = { ok: true, fresh: true };
          if (r.body.bundle) merged = storage.mergeCloud(r.body.bundle, { keepPlayer: false });
          storage.setPlayer({ id: r.body.playerId, handle: r.body.handle, norm: r.body.norm, status: 'verified', token: r.body.token, pendingPin: '', since: Date.now() });
          changed();
          return { ok: true, status: 'verified', restored: !!r.body.bundle && merged.ok, message: `Welcome back, ${r.body.handle}.` };
        }
        if (r.status === 404) return { ok: false, code: 'unknown', message: 'No driver with that name.' };
        if (r.status === 403) {
          const n = r.body.triesLeft;
          return { ok: false, code: 'pin', triesLeft: n, message: n === 1 ? 'Wrong PIN — 1 try left before a short lock.' : `Wrong PIN — ${n} tries left.` };
        }
        if (r.status === 429) {
          const mins = Math.ceil((r.body.retryAfterSec || 900) / 60);
          return { ok: false, code: 'locked', message: mins > 90 ? 'Too many wrong PINs — try again tomorrow.' : `Too many wrong PINs — try again in ${mins} min.` };
        }
        if (r.status === 400) return { ok: false, code: r.body.error || 'invalid', message: r.body.message || 'Check the name and PIN.' };
        return NET;
      } catch (_) {
        return NET;
      }
    },

    /** Change the PIN (Settings). Needs this phone to be signed in. */
    async changePin(pinRaw) {
      const p = validatePin(pinRaw);
      if (!p.ok) return { ok: false, code: p.code, message: p.message };
      if (!api || me().status !== 'verified' || !me().token) return { ok: false, code: 'auth', message: 'Reserve your name first.' };
      if (!online()) return { ok: false, code: 'offline', message: 'Changing the PIN needs a connection.' };
      try {
        const r = await call('POST', '/v1/pin', { playerId: me().id, token: me().token, pin: p.pin });
        if (r.status === 200) return { ok: true, message: 'PIN changed.' };
        if (r.status === 403) return { ok: false, code: 'auth', message: 'Sign in again with your name and PIN first.' };
        if (r.status === 400) return { ok: false, code: r.body.error, message: r.body.message || 'Choose another PIN.' };
        return NET;
      } catch (_) { return NET; }
    },

    /**
     * A name chosen offline is registered when a connection is back.
     * → 'verified' | 'taken' (someone got it first — ask for another) | 'later' | 'none'
     */
    async syncPending() {
      if (me().status !== 'pending' || !api || !online()) return 'none';
      if (!me().pendingPin) return 'pin';
      const r = await api_.register(me().handle, me().pendingPin);
      if (r.ok) return 'verified';
      return r.code === 'taken' ? 'taken' : 'later';
    },

    /** Short words for Settings — no technical terms. */
    describe() {
      const p = me();
      if (!p.handle) return '';
      if (p.status === 'verified' && !p.token) return 'Reserved for you · sign in to keep progress online';
      if (p.status === 'verified') return 'Reserved for you · progress kept online';
      if (p.status === 'pending') return 'On this device · checked online when you’re connected';
      return 'Saved on this device';
    },
  };
  return api_;
}
