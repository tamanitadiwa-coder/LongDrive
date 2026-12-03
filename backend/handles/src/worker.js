// LongDrive — online registry: driver names, PINs and cloud copies of
// progress. A Cloudflare Worker + D1 database on the free plan.
//
//   GET  /v1/health                    → { ok: true }
//   GET  /v1/handles/:name             → { available, handle, norm }            (advisory only)
//   POST /v1/handles                   { handle, playerId, pin }
//                                      → 201 { handle, norm, playerId, token }  name claimed
//                                      → 409 taken · 409 player_exists · 400 invalid name / PIN
//   POST /v1/handles/rename            { handle, playerId, token } → 200 · 409 taken · 403
//   POST /v1/pin                       { playerId, token, pin }    → 200 · 400 · 403     (change PIN)
//   POST /v1/restore                   { handle, pin }
//                                      → 200 { handle, norm, playerId, token, bundle|null, rev }
//                                      → 403 { error: 'pin', triesLeft } · 429 { error: 'locked', retryAfterSec } · 404 unknown
//   POST /v1/save                      { playerId, token, bundle, progress, rev }
//                                      → 200 { rev }  · 409 { error: 'behind', bundle, rev } (server copy has more progress)
//   POST /v1/load                      { playerId, token } → 200 { handle, norm, bundle|null, rev }
//
// No database credential ever reaches the game: the database is bound to
// the Worker inside Cloudflare. A device proves who it is with a random
// token (stored here only as a hash). A PIN is only needed to sign in on a
// device that has no token (new phone, or Safari deleted the website data).
// Wrong PINs lock the name for a while, so 4 digits can't be guessed.
// Uniqueness is guaranteed by UNIQUE constraints in schema.sql.

import { validateHandle, validatePin } from '../../../js/core/handle-rules.js';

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
const pinHash = (salt, pin) => sha256Hex(`${salt}:${pin}`);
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

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    const path = url.pathname.replace(/\/+$/, '');
    const now = Date.now();
    const deny = () => json(req, env, 403, { error: 'token', message: 'Sign in again with your name and PIN.' });
    try {
      if (req.method === 'GET' && path === '/v1/health') return json(req, env, 200, { ok: true });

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
            .bind(v.norm, v.handle, b.playerId, salt, await pinHash(salt, p.pin), now, now).run();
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
          .bind(salt, await pinHash(salt, p.pin), now, me.player_id).run();
        return json(req, env, 200, { ok: true });
      }

      // ---- sign in on another device / after the phone lost its data
      if (req.method === 'POST' && path === '/v1/restore') {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const row = await env.DB.prepare('SELECT * FROM handles WHERE norm = ?').bind(v.norm).first();
        if (!row) return json(req, env, 404, { error: 'unknown', message: 'No driver with that name.' });
        if (row.locked_until > now) {
          return json(req, env, 429, { error: 'locked', retryAfterSec: Math.ceil((row.locked_until - now) / 1000), message: 'Too many wrong PINs — try again later.' });
        }
        const p = String(b.pin == null ? '' : b.pin).trim();
        if (!/^\d{4}$/.test(p) || !same(await pinHash(row.pin_salt, p), row.pin_hash)) {
          const fails = row.pin_fails + 1;
          const lock = fails % PIN_TRIES === 0 ? now + (fails === PIN_TRIES ? LOCK_SHORT : LOCK_LONG) : 0;
          await env.DB.prepare('UPDATE handles SET pin_fails = ?, locked_until = ? WHERE player_id = ?').bind(fails, lock, row.player_id).run();
          if (lock) return json(req, env, 429, { error: 'locked', retryAfterSec: Math.ceil((lock - now) / 1000), message: 'Too many wrong PINs — try again later.' });
          return json(req, env, 403, { error: 'pin', triesLeft: PIN_TRIES - (fails % PIN_TRIES), message: 'Wrong PIN.' });
        }
        if (row.pin_fails) await env.DB.prepare('UPDATE handles SET pin_fails = 0, locked_until = 0 WHERE player_id = ?').bind(row.player_id).run();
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
        const cur = await savedCopy(env, me.player_id);
        // never let an older copy (another phone that has not synced) wind progress back
        if (cur && cur.progress > progress) return json(req, env, 409, { error: 'behind', bundle: cur.bundle, rev: cur.rev });
        const rev = (cur ? cur.rev : 0) + 1;
        await env.DB.prepare('INSERT INTO saves (player_id, bundle, progress, rev, updated_at) VALUES (?, ?, ?, ?, ?) ' +
          'ON CONFLICT(player_id) DO UPDATE SET bundle = excluded.bundle, progress = excluded.progress, rev = excluded.rev, updated_at = excluded.updated_at')
          .bind(me.player_id, b.bundle, progress, rev, now).run();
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

      return json(req, env, 404, { error: 'not_found' });
    } catch (e) {
      if (e instanceof SyntaxError || /too large|bad body/.test(String(e && e.message))) return json(req, env, 400, { error: 'bad_request' });
      return json(req, env, 500, { error: 'server', message: 'Server problem — try again.' });
    }
  },
};
