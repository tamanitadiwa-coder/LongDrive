// LongDrive — global leaderboard (client side of backend/handles /v1/runs,
// /v1/leaderboard, /v1/leaderboard/me).
//
// A finished run is ALWAYS saved on the phone first (storage.recordRun); this
// module then queues it for the world ranking and sends it when it can:
//   • signed in + online   → sent at once; the server checks it and answers
//                            with the real rank (game over shows that answer)
//   • offline / no server  → kept in a queue on this phone (localStorage) and
//                            sent when the connection returns or at start-up
//   • name not reserved    → kept too, and sent once the name is reserved
// Nothing here ever invents a rank: only server answers are shown as ranks.
// The server refuses duplicates, so re-sending a queued run is always safe.

const QUEUE_KEY = 'longdrive.runQueue';
const BOARD_KEY = 'longdrive.boardCache'; // last Top 100 seen, for offline viewing (marked as such)
const MAX_QUEUE = 200;
const MAX_AGE_MS = 29 * 24 * 3600 * 1000; // the server accepts runs up to 30 days old
const TOP_TTL_MS = 30000;

export function createLeaderboard({ storage, identity, cfg, fetchImpl }) {
  const api = String(cfg.handleApi || '').replace(/\/+$/, '');
  const timeoutMs = cfg.timeoutMs || 8000;
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const me = () => storage.data.player;
  const signedIn = () => !!api && me().status === 'verified' && !!me().token && !!me().id;
  const listeners = new Set();
  const emit = (ev) => { for (const fn of listeners) { try { fn(ev); } catch (_) {} } };
  const results = new Map();   // runId → { state: 'ranked'|'duplicate'|'rejected', body }
  let flushing = null, blockedUntil = 0;
  let top = null;              // { at, total, rows, offline }

  const readQ = () => { try { const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); return Array.isArray(q) ? q : []; } catch (_) { return []; } };
  const writeQ = (q) => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE))); } catch (_) {} };

  async function call(method, path, body) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = setTimeout(() => ctl && ctl.abort(), timeoutMs);
    try {
      const r = await doFetch(api + path, {
        method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
        signal: ctl ? ctl.signal : undefined, cache: 'no-store',
      });
      let j = {};
      try { j = await r.json(); } catch (_) {}
      return { status: r.status, body: j };
    } finally { clearTimeout(t); }
  }

  /** Send queued runs, oldest first. Stops at the first network problem (they stay queued). */
  function flush() {
    if (flushing) return flushing;
    if (!signedIn() || !online() || Date.now() < blockedUntil) return Promise.resolve('later');
    const job = (async () => {
      await null; // never finish synchronously (the busy flag below must be set first)
      let q = readQ().filter((x) => Date.now() - x.endedAt < MAX_AGE_MS);
      writeQ(q);
      try {
        while (q.length) {
          const run = q[0];
          let r;
          try { r = await call('POST', '/v1/runs', { playerId: me().id, token: me().token, run }); } catch (_) { return 'later'; }
          if (r.status === 200) {
            results.set(run.id, { state: r.body.duplicate ? 'duplicate' : 'ranked', body: r.body });
          } else if (r.status === 422 || r.status === 409) {
            results.set(run.id, { state: 'rejected', body: r.body }); // never rankable: don't retry forever
          } else if (r.status === 429) {
            blockedUntil = Date.now() + (r.body.retryAfterSec || 60) * 1000;
            setTimeout(() => flush(), (r.body.retryAfterSec || 60) * 1000 + 500);
            return 'later';
          } else {
            return 'later'; // signed out (403), server problem: keep the queue
          }
          q = readQ().filter((x) => x.id !== run.id);
          writeQ(q);
          top = null; // the ranking changed
          emit({ type: 'result', runId: run.id, result: results.get(run.id), queued: q.length });
        }
        return 'done';
      } finally {
        emit({ type: 'queue', queued: readQ().length });
      }
    })();
    flushing = job;
    job.finally(() => { if (flushing === job) flushing = null; });
    return job;
  }

  if (typeof window !== 'undefined') window.addEventListener('online', () => setTimeout(flush, 800));

  return {
    get enabled() { return !!api; },
    get signedIn() { return signedIn(); },
    get queued() { return readQ().length; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    flush,

    /**
     * A run just finished (already saved on the phone). Queue it and try to
     * send it. Resolves with what the game-over screen may show:
     * { state: 'off' | 'local' (name not reserved) | 'pending' (offline / server
     *   unreachable — queued) | 'ranked' | 'duplicate' | 'rejected', body? }
     */
    async submit(result, { car, careerRuns }) {
      if (!api) return { state: 'off' };
      const run = {
        id: String(result.runId || ''), distance: Math.max(0, Math.floor(result.distance || 0)), score: Math.max(0, Math.floor(result.score || 0)),
        timeSec: Math.round((result.time || 0) * 1000) / 1000, endedAt: Date.now(),
        nearMisses: result.nearMisses || 0, bestCombo: result.bestCombo || 0, car, careerRuns,
      };
      if (!run.id || !run.timeSec) return { state: 'rejected', body: { message: 'Run too short.' } };
      const q = readQ();
      if (!q.some((x) => x.id === run.id)) { q.push(run); writeQ(q); }
      if (!signedIn()) return { state: 'local' };
      if (!online()) return { state: 'pending' };
      await flush();
      if (!results.has(run.id) && readQ().some((x) => x.id === run.id)) await flush(); // a send already under way missed it
      return results.get(run.id) || { state: 'pending' };
    },

    /** Top 100 (cached 30 s). → { at, total, rows, offline } or throws when nothing is available. */
    async top(force = false) {
      if (!api) throw new Error('off');
      if (!force && top && Date.now() - top.at < TOP_TTL_MS) return top;
      try {
        if (!online()) throw new Error('offline');
        const r = await call('GET', '/v1/leaderboard?offset=0&limit=100');
        if (r.status !== 200 || !Array.isArray(r.body.rows)) throw new Error('http ' + r.status);
        top = { at: Date.now(), total: r.body.total, rows: r.body.rows, offline: false };
        try { localStorage.setItem(BOARD_KEY, JSON.stringify(top)); } catch (_) {}
        return top;
      } catch (e) {
        // offline: the last list seen on this phone, clearly marked with its time
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(BOARD_KEY) || 'null'); } catch (_) {}
        if (saved && Array.isArray(saved.rows)) return { ...saved, offline: true };
        throw e;
      }
    },

    /** This driver's position (also outside the Top 100). → { total, me, around } | null when not signed in. */
    async mine() {
      if (!signedIn()) return null;
      const r = await call('POST', '/v1/leaderboard/me', { playerId: me().id, token: me().token });
      if (r.status !== 200) throw new Error('http ' + r.status);
      return r.body;
    },
  };
}
