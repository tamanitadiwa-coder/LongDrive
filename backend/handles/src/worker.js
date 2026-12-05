// LongDrive — online registry: driver names, PINs and cloud copies of
// progress. A Cloudflare Worker + D1 database on the free plan.
//
//   GET  /v1/health                    → { ok: true, ready, pin, db }
//                                        pin: PIN_PEPPER secret is set · db: 'ok' | 'no_binding' | 'missing_tables' | 'error'
//                                        ready: both — names can be claimed
//                                        pinProblem (only when pin is false): missing | not_text | too_short | example_value
//                                        version: first 8 characters of the deployed version id
//   GET  /v1/handles/:name             → { available, handle, norm }            (advisory only)
//   POST /v1/handles                   { handle, playerId, pin }
//                                      → 201 { handle, norm, playerId, token }  name claimed
//                                      → 409 taken · 409 player_exists · 400 invalid name / PIN
//   POST /v1/handles/rename            { handle, playerId, token } → 200 · 409 taken · 403
//   POST /v1/pin                       { playerId, token, pin }    → 200 · 400 · 403     (change PIN)
//   POST /v1/restore                   { handle, pin }
//                                      → 200 { handle, norm, playerId, token, bundle|null, rev }
//                                      → 403 { error: 'pin', triesLeft } · 429 { error: 'locked', retryAfterSec } · 404 unknown
//   POST /v1/save                      { playerId, token, bundle, progress, baseRev }
//                                      → 200 { rev }
//                                      → 409 { error: 'stale', bundle, rev }   the server copy changed since this phone last
//                                        synced (baseRev ≠ rev): merge it in first, then upload again
//                                      → 409 { error: 'behind', bundle, rev }  it has more progress than this copy
//   POST /v1/load                      { playerId, token } → 200 { handle, norm, bundle|null, rev }
//   POST /v1/account/delete            { playerId, token, pin } → 200   name released, progress + sign-ins deleted
//
// No database credential ever reaches the game: the database is bound to
// the Worker inside Cloudflare. A device proves who it is with a random
// token (stored here only as a hash). A PIN is only needed to sign in on a
// device that has no token (new phone, or Safari deleted the website data).
// Wrong PINs lock the name for a while, so 4 digits can't be guessed.
// Uniqueness is guaranteed by UNIQUE constraints (migrations/0001_init.sql).
//
// PINs: HMAC-SHA256(PIN_PEPPER, salt + ':' + PIN). PIN_PEPPER is a Worker
// SECRET (never in the database or the code), so a copy of the database
// alone is not enough to try the 10,000 possible PINs offline. Without the
// secret the Worker refuses to claim names or check PINs at all.

import { validateHandle, validatePin } from './handle-rules.js';
import { SCHEMA_SQL } from './schema.js';

const PLAYER_ID = /^[A-Za-z0-9-]{16,64}$/;
const MAX_BUNDLE = 64 * 1024;
// Wrong-PIN lockout: 5 tries, then 15 minutes; every further 5 wrong tries
// in a row lock the name for 24 hours. A 4-digit PIN would take years.
const PIN_TRIES = 5;
const LOCK_SHORT = 15 * 60 * 1000;
const LOCK_LONG = 24 * 60 * 60 * 1000;

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes('*') || allowed.includes(origin);
  return ok
    ? { 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
    : { Vary: 'Origin' };
}
function json(req, env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(req, env) },
  });
}
async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomB64(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const newToken = () => randomB64(32);
const enc = new TextEncoder();
const keyCache = new Map();
async function pinHash(env, salt, pin) {
  let key = keyCache.get(env.PIN_PEPPER);
  if (!key) {
    key = await crypto.subtle.importKey('raw', enc.encode(env.PIN_PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keyCache.set(env.PIN_PEPPER, key);
  }
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${salt}:${pin}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// the example value from .dev.vars.example is public, so it never counts as a secret
/** Why the PIN secret is not usable, or '' when it is. Says nothing about the value itself. */
function pepperProblem(env) {
  const v = env.PIN_PEPPER;
  if (v === undefined) return 'missing';          // this deployed version has no binding named PIN_PEPPER
  if (typeof v !== 'string') return 'not_text';   // a binding of another kind (e.g. Secrets Store) — needs type "Secret"
  if (v.length < 20) return 'too_short';
  if (/paste-a-long-random-secret/.test(v)) return 'example_value';
  return '';
}
const pepperReady = (env) => pepperProblem(env) === '';
/** Constant-time compare of two hex strings of equal length. */
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
const isUnique = (e, col) => /UNIQUE constraint failed/i.test(String(e && e.message)) && (!col || String(e.message).includes(col));
async function readBody(req, limit = 2048) {
  const text = await req.text();
  if (text.length > limit) throw new Error('too large');
  const b = JSON.parse(text);
  if (!b || typeof b !== 'object') throw new Error('bad body');
  return b;
}

async function addToken(env, playerId) {
  const token = newToken();
  const now = Date.now();
  await env.DB.prepare('INSERT INTO tokens (token_hash, player_id, created_at, used_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), playerId, now, now).run();
  return token;
}
/** The player this device token belongs to, or null. */
async function who(env, playerId, token) {
  if (!PLAYER_ID.test(String(playerId || '')) || typeof token !== 'string' || token.length < 20) return null;
  const row = await env.DB.prepare('SELECT player_id FROM tokens WHERE token_hash = ?').bind(await sha256Hex(token)).first();
  if (!row || row.player_id !== playerId) return null;
  return env.DB.prepare('SELECT norm, display, player_id FROM handles WHERE player_id = ?').bind(playerId).first();
}
async function savedCopy(env, playerId) {
  return env.DB.prepare('SELECT bundle, progress, rev FROM saves WHERE player_id = ?').bind(playerId).first();
}

// ---- database tables ---------------------------------------------------------
// The tables come from migrations/0001_init.sql (applied by `npm run deploy`).
// If a deploy skipped that step, the Worker creates them itself the first time
// it finds them missing (same SQL, every statement "IF NOT EXISTS", so it can
// never touch existing data), instead of failing every request with HTTP 500.
const TABLES = ['handles', 'tokens', 'saves'];
const isMissingSchema = (e) => /no such table/i.test(String(e && (e.message || e)));
// comments removed first: some contain ';' (the schema has no '--' inside strings)
const schemaStatements = () => SCHEMA_SQL.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
  .split(';').map((x) => x.trim()).filter(Boolean);
async function ensureSchema(env) {
  // one at a time, in order (the index needs its table first); each is IF NOT EXISTS
  for (const q of schemaStatements()) await env.DB.prepare(q).run();
}
async function dbState(env) {
  if (!env.DB || typeof env.DB.prepare !== 'function') return 'no_binding';
  try {
    const r = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${TABLES.map(() => '?').join(', ')})`)
      .bind(...TABLES).all();
    return (r.results || []).length === TABLES.length ? 'ok' : 'missing_tables';
  } catch (e) {
    console.error('LongDrive health: database check failed:', e && e.message);
    return 'error';
  }
}

export default {
  async fetch(req, env) {
    // a POST body can only be read once: keep a copy for one retry after creating the tables
    const spare = req.method === 'POST' ? req.clone() : null;
    try {
      return await handle(req, env);
    } catch (e) {
      if (isMissingSchema(e) && env.DB) {
        try {
          console.warn('LongDrive: database tables missing — creating them from migrations/0001_init.sql');
          await ensureSchema(env);
          return await handle(spare || req, env);
        } catch (e2) {
          console.error('LongDrive: request failed after creating tables:', e2 && e2.message);
        }
      } else {
        console.error('LongDrive: request failed:', e && e.message);
      }
      return json(req, env, 500, { error: 'server', message: 'Server problem — try again.' });
    }
  },
};

async function handle(req, env) {
  {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    const path = url.pathname.replace(/\/+$/, '');
    const now = Date.now();
    const deny = () => json(req, env, 403, { error: 'token', message: 'Sign in again with your name and PIN.' });
    const notReady = () => json(req, env, 503, { error: 'setup', message: 'Names can’t be reserved right now — try again later.' });
    /** Checks a PIN with the lockout rules. → null if right, or the Response to send. */
    async function checkPin(row, pinRaw) {
      if (row.locked_until > now) {
        return json(req, env, 429, { error: 'locked', retryAfterSec: Math.ceil((row.locked_until - now) / 1000), message: 'Too many wrong PINs — try again later.' });
      }
      const p = String(pinRaw == null ? '' : pinRaw).trim();
      if (/^\d{4}$/.test(p) && same(await pinHash(env, row.pin_salt, p), row.pin_hash)) {
        if (row.pin_fails) await env.DB.prepare('UPDATE handles SET pin_fails = 0, locked_until = 0 WHERE player_id = ?').bind(row.player_id).run();
        return null;
      }
      const fails = row.pin_fails + 1;
      const lock = fails % PIN_TRIES === 0 ? now + (fails === PIN_TRIES ? LOCK_SHORT : LOCK_LONG) : 0;
      await env.DB.prepare('UPDATE handles SET pin_fails = ?, locked_until = ? WHERE player_id = ?').bind(fails, lock, row.player_id).run();
      if (lock) return json(req, env, 429, { error: 'locked', retryAfterSec: Math.ceil((lock - now) / 1000), message: 'Too many wrong PINs — try again later.' });
      return json(req, env, 403, { error: 'pin', triesLeft: PIN_TRIES - (fails % PIN_TRIES), message: 'Wrong PIN.' });
    }
    try {
      if (req.method === 'GET' && path === '/v1/health') {
        let db = await dbState(env);
        if (db === 'missing_tables') {
          try { await ensureSchema(env); db = await dbState(env); } catch (e) { console.error('LongDrive health: creating tables failed:', e && e.message); }
        }
        const pin = pepperReady(env);
        const out = { ok: true, ready: pin && db === 'ok', pin, db };
        if (!pin) out.pinProblem = pepperProblem(env);
        // which deployed version answered (compare with Cloudflare → Deployments)
        if (env.CF_VERSION_METADATA && env.CF_VERSION_METADATA.id) out.version = String(env.CF_VERSION_METADATA.id).slice(0, 8);
        return json(req, env, 200, out);
      }
      if (req.method === 'POST' && ['/v1/handles', '/v1/pin', '/v1/restore', '/v1/account/delete'].includes(path) && !pepperReady(env)) return notReady();

      // ---- availability (advisory only)
      const m = /^\/v1\/handles\/([^/]+)$/.exec(path);
      if (req.method === 'GET' && m && m[1] !== 'rename') {
        const v = validateHandle(decodeURIComponent(m[1]));
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const row = await env.DB.prepare('SELECT 1 FROM handles WHERE norm = ?').bind(v.norm).first();
        return json(req, env, 200, { available: !row, handle: v.handle, norm: v.norm });
      }

      // ---- claim a name (with a PIN)
      if (req.method === 'POST' && path === '/v1/handles') {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const p = validatePin(b.pin);
        if (!p.ok) return json(req, env, 400, { error: p.code, message: p.message });
        if (!PLAYER_ID.test(String(b.playerId || ''))) return json(req, env, 400, { error: 'player', message: 'Bad player id.' });
        const salt = randomB64(16);
        try {
          await env.DB.prepare('INSERT INTO handles (norm, display, player_id, pin_salt, pin_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(v.norm, v.handle, b.playerId, salt, await pinHash(env, salt, p.pin), now, now).run();
        } catch (e) {
          if (isUnique(e, 'norm')) return json(req, env, 409, { error: 'taken', message: 'That name is taken — try another.' });
          if (isUnique(e, 'player_id')) return json(req, env, 409, { error: 'player_exists', message: 'This device already has a name.' });
          throw e;
        }
        const token = await addToken(env, b.playerId);
        return json(req, env, 201, { handle: v.handle, norm: v.norm, playerId: b.playerId, token });
      }

      // ---- rename (keeps the same player and progress; old name released in the same statement)
      if (req.method === 'POST' && path === '/v1/handles/rename') {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        try {
          await env.DB.prepare('UPDATE handles SET norm = ?, display = ?, updated_at = ? WHERE player_id = ?').bind(v.norm, v.handle, now, me.player_id).run();
        } catch (e) {
          if (isUnique(e, 'norm')) return json(req, env, 409, { error: 'taken', message: 'That name is taken — try another.' });
          throw e;
        }
        return json(req, env, 200, { handle: v.handle, norm: v.norm });
      }

      // ---- change PIN (from a signed-in device)
      if (req.method === 'POST' && path === '/v1/pin') {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const p = validatePin(b.pin);
        if (!p.ok) return json(req, env, 400, { error: p.code, message: p.message });
        const salt = randomB64(16);
        await env.DB.prepare('UPDATE handles SET pin_salt = ?, pin_hash = ?, pin_fails = 0, locked_until = 0, updated_at = ? WHERE player_id = ?')
          .bind(salt, await pinHash(env, salt, p.pin), now, me.player_id).run();
        return json(req, env, 200, { ok: true });
      }

      // ---- sign in on another device / after the phone lost its data
      if (req.method === 'POST' && path === '/v1/restore') {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const row = await env.DB.prepare('SELECT * FROM handles WHERE norm = ?').bind(v.norm).first();
        if (!row) return json(req, env, 404, { error: 'unknown', message: 'No driver with that name.' });
        const bad = await checkPin(row, b.pin);
        if (bad) return bad;
        const token = await addToken(env, row.player_id);
        const s = await savedCopy(env, row.player_id);
        return json(req, env, 200, { handle: row.display, norm: row.norm, playerId: row.player_id, token, bundle: s ? s.bundle : null, rev: s ? s.rev : 0 });
      }

      // ---- upload progress
      if (req.method === 'POST' && path === '/v1/save') {
        const b = await readBody(req, MAX_BUNDLE + 1024);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        if (typeof b.bundle !== 'string' || b.bundle.length > MAX_BUNDLE) return json(req, env, 400, { error: 'bundle' });
        const progress = Number(b.progress);
        if (!Number.isFinite(progress) || progress < 0) return json(req, env, 400, { error: 'progress' });
        const baseRev = Number.isInteger(b.baseRev) && b.baseRev >= 0 ? b.baseRev : -1;
        const cur = await savedCopy(env, me.player_id);
        // 1. The phone must have merged the latest server copy before replacing it
        //    (a phone that was offline, or lost its data, gets the server copy back first).
        if (cur && baseRev !== cur.rev) return json(req, env, 409, { error: 'stale', bundle: cur.bundle, rev: cur.rev });
        // 2. Belt and braces: a copy with less progress never replaces one with more.
        if (cur && cur.progress > progress) return json(req, env, 409, { error: 'behind', bundle: cur.bundle, rev: cur.rev });
        const rev = (cur ? cur.rev : 0) + 1;
        // 3. Atomic compare-and-swap: if another phone saved in between, nothing is written.
        const w = cur
          ? await env.DB.prepare('UPDATE saves SET bundle = ?, progress = ?, rev = ?, updated_at = ? WHERE player_id = ? AND rev = ?')
            .bind(b.bundle, progress, rev, now, me.player_id, cur.rev).run()
          : await env.DB.prepare('INSERT OR IGNORE INTO saves (player_id, bundle, progress, rev, updated_at) VALUES (?, ?, ?, ?, ?)')
            .bind(me.player_id, b.bundle, progress, rev, now).run();
        if (!w.meta || !w.meta.changes) {
          const now2 = await savedCopy(env, me.player_id);
          return json(req, env, 409, { error: 'stale', bundle: now2 ? now2.bundle : null, rev: now2 ? now2.rev : 0 });
        }
        return json(req, env, 200, { rev });
      }

      // ---- download progress (signed-in device)
      if (req.method === 'POST' && path === '/v1/load') {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const s = await savedCopy(env, me.player_id);
        return json(req, env, 200, { handle: me.display, norm: me.norm, bundle: s ? s.bundle : null, rev: s ? s.rev : 0 });
      }

      // ---- delete the account (needs the device AND the PIN): name released, everything removed
      if (req.method === 'POST' && path === '/v1/account/delete') {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const row = await env.DB.prepare('SELECT * FROM handles WHERE player_id = ?').bind(me.player_id).first();
        const bad = await checkPin(row, b.pin);
        if (bad) return bad;
        await env.DB.batch([
          env.DB.prepare('DELETE FROM saves WHERE player_id = ?').bind(me.player_id),
          env.DB.prepare('DELETE FROM tokens WHERE player_id = ?').bind(me.player_id),
          env.DB.prepare('DELETE FROM handles WHERE player_id = ?').bind(me.player_id),
        ]);
        return json(req, env, 200, { ok: true });
      }

      return json(req, env, 404, { error: 'not_found' });
    } catch (e) {
      if (e instanceof SyntaxError || /too large|bad body/.test(String(e && e.message))) return json(req, env, 400, { error: 'bad_request' });
      throw e; // logged (never with the request body) and answered with 500 by fetch() above
    }
  }
}
