// LongDrive — handle registry (Cloudflare Worker + D1 database, free tier).
//
//   GET  /v1/handles/:name          → 200 { available, handle, norm }   or 400 { error, message }
//   POST /v1/handles                { handle, playerId }
//                                   → 201 { handle, norm, token }        registered
//                                   → 409 { error: 'taken' }             someone already has it
//                                   → 409 { error: 'player_exists' }     this device already registered (use rename)
//   POST /v1/handles/rename         { handle, playerId, token }
//                                   → 200 { handle, norm }  · 409 taken · 403 bad token · 404 unknown player
//
// The game never sees a database credential: the database is bound to the
// Worker on Cloudflare's side. The only secret a device holds is its own
// rename token, returned once at registration and stored as a hash here.
// Uniqueness is guaranteed by UNIQUE constraints in schema.sql — the check
// endpoint is only a convenience and is never trusted on its own.

import { validateHandle } from '../../../js/core/handle-rules.js';

const PLAYER_ID = /^[A-Za-z0-9-]{16,64}$/;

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
function newToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const isUnique = (e, col) => /UNIQUE constraint failed/i.test(String(e && e.message)) && (!col || String(e.message).includes(col));
async function readBody(req) {
  const text = await req.text();
  if (text.length > 2048) throw new Error('too large');
  const b = JSON.parse(text);
  if (!b || typeof b !== 'object') throw new Error('bad body');
  return b;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    const path = url.pathname.replace(/\/+$/, '');
    try {
      // ---- availability (advisory only)
      const m = /^\/v1\/handles\/([^/]+)$/.exec(path);
      if (req.method === 'GET' && m && m[1] !== 'rename') {
        const v = validateHandle(decodeURIComponent(m[1]));
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const row = await env.DB.prepare('SELECT 1 FROM handles WHERE norm = ?').bind(v.norm).first();
        return json(req, env, 200, { available: !row, handle: v.handle, norm: v.norm });
      }
      // ---- register
      if (req.method === 'POST' && path === '/v1/handles') {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        if (!PLAYER_ID.test(String(b.playerId || ''))) return json(req, env, 400, { error: 'player', message: 'Bad player id.' });
        const token = newToken();
        const now = Date.now();
        try {
          await env.DB.prepare('INSERT INTO handles (norm, display, player_id, token_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(v.norm, v.handle, b.playerId, await sha256Hex(token), now, now).run();
        } catch (e) {
          if (isUnique(e, 'norm')) return json(req, env, 409, { error: 'taken', message: 'That name is taken — try another.' });
          if (isUnique(e, 'player_id')) return json(req, env, 409, { error: 'player_exists', message: 'This device already has a name.' });
          throw e;
        }
        return json(req, env, 201, { handle: v.handle, norm: v.norm, token });
      }
      // ---- rename (keeps the same player; the old name is released in the same statement)
      if (req.method === 'POST' && path === '/v1/handles/rename') {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const row = await env.DB.prepare('SELECT token_hash FROM handles WHERE player_id = ?').bind(String(b.playerId || '')).first();
        if (!row) return json(req, env, 404, { error: 'unknown_player', message: 'Name not found on the server.' });
        if (row.token_hash !== (await sha256Hex(String(b.token || '')))) return json(req, env, 403, { error: 'token', message: 'Not allowed.' });
        try {
          await env.DB.prepare('UPDATE handles SET norm = ?, display = ?, updated_at = ? WHERE player_id = ?')
            .bind(v.norm, v.handle, Date.now(), b.playerId).run();
        } catch (e) {
          if (isUnique(e, 'norm')) return json(req, env, 409, { error: 'taken', message: 'That name is taken — try another.' });
          throw e;
        }
        return json(req, env, 200, { handle: v.handle, norm: v.norm });
      }
      if (req.method === 'GET' && path === '/v1/health') return json(req, env, 200, { ok: true });
      return json(req, env, 404, { error: 'not_found' });
    } catch (e) {
      if (e instanceof SyntaxError || /too large|bad body/.test(String(e && e.message))) return json(req, env, 400, { error: 'bad_request' });
      return json(req, env, 500, { error: 'server', message: 'Server problem — try again.' });
    }
  },
};
