// LongDrive registry Worker — single-file build of src/worker.js + src/handle-rules.js
// (tools/build-worker-bundle.sh). Paste into Cloudflare → Workers → Edit code. Do not edit here.
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/handle-rules.js
var HANDLE_MIN = 3;
var HANDLE_MAX = 16;
var RESERVED = /* @__PURE__ */ new Set([
  "admin",
  "administrator",
  "moderator",
  "mod",
  "mods",
  "support",
  "staff",
  "official",
  "system",
  "root",
  "null",
  "undefined",
  "anonymous",
  "player",
  "guest",
  "longdrive",
  "tamany",
  "tamanytech",
  "developer",
  "dev"
]);
var BLOCKED = [
  "fuck",
  "shit",
  "cunt",
  "bitch",
  "nigg",
  "fagg",
  "whore",
  "slut",
  "nazi",
  "hitler",
  "porn",
  "pussy",
  "asshole",
  "retard",
  "kaffir",
  "kafir",
  "wank",
  "twat",
  "bastard",
  "molest",
  "paedo",
  "rapist"
];
var LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b", 9: "g" };
function normalizeHandle(raw) {
  return String(raw == null ? "" : raw).trim().toLowerCase().replace(/[._-]/g, "");
}
__name(normalizeHandle, "normalizeHandle");
function validateHandle(raw) {
  const handle2 = String(raw == null ? "" : raw).trim();
  const fail = /* @__PURE__ */ __name((code, message) => ({ ok: false, code, message, handle: handle2 }), "fail");
  if (!handle2) return fail("empty", "Enter a name to drive under.");
  if (/\s/.test(handle2)) return fail("space", "No spaces \u2014 try Night_Rider or NightRider.");
  if (handle2.length < HANDLE_MIN) return fail("short", `At least ${HANDLE_MIN} characters.`);
  if (handle2.length > HANDLE_MAX) return fail("long", `${HANDLE_MAX} characters at most.`);
  if (!/^[A-Za-z0-9._-]+$/.test(handle2)) return fail("chars", "Use letters, numbers and . _ - only.");
  if (!/^[A-Za-z]/.test(handle2)) return fail("start", "Start with a letter.");
  if (/[._-]$/.test(handle2)) return fail("end", "End with a letter or number.");
  if (/[._-]{2}/.test(handle2)) return fail("double", "Only one . _ or - in a row.");
  const norm = normalizeHandle(handle2);
  if (norm.length < HANDLE_MIN) return fail("short", `At least ${HANDLE_MIN} letters or numbers.`);
  if (RESERVED.has(norm)) return fail("reserved", "That name is reserved \u2014 try another.");
  const plain = norm.replace(/[0-9]/g, (d) => LEET[d] || d);
  if (BLOCKED.some((w) => plain.includes(w) || norm.includes(w))) return fail("blocked", "That name isn\u2019t allowed \u2014 try another.");
  return { ok: true, handle: handle2, norm };
}
__name(validateHandle, "validateHandle");
var PIN_LENGTH = 4;
function validatePin(raw) {
  const pin = String(raw == null ? "" : raw).trim();
  const fail = /* @__PURE__ */ __name((code, message) => ({ ok: false, code, message }), "fail");
  if (!pin) return fail("pin_empty", "Choose a 4-digit PIN.");
  if (!/^\d+$/.test(pin)) return fail("pin_digits", "Numbers only.");
  if (pin.length !== PIN_LENGTH) return fail("pin_length", "Exactly 4 digits.");
  const d = [...pin].map(Number);
  const step = d[1] - d[0];
  const run = (step === 1 || step === -1 || step === 0) && d.every((x, i) => !i || x - d[i - 1] === step);
  if (run || pin[0] === pin[2] && pin[1] === pin[3]) return fail("pin_easy", "Too easy to guess \u2014 try another PIN.");
  return { ok: true, pin };
}
__name(validatePin, "validatePin");

// src/schema.js
var SCHEMA_SQL = `-- LongDrive online registry (Cloudflare D1 / SQLite): driver names, PINs and
-- cloud copies of progress.
-- Uniqueness is enforced HERE, by the database, not by the game:
-- two players claiming the same name at the same moment cannot both succeed.

CREATE TABLE IF NOT EXISTS handles (
  norm         TEXT NOT NULL UNIQUE,       -- lower-case, separators removed (see js/core/handle-rules.js)
  display      TEXT NOT NULL,              -- as the player typed it, e.g. Night_Rider
  player_id    TEXT NOT NULL UNIQUE,       -- random id created on the player's first device
  pin_salt     TEXT NOT NULL,              -- random, per player
  pin_hash     TEXT NOT NULL,              -- SHA-256(salt + ':' + PIN); the PIN itself is never stored
  pin_fails    INTEGER NOT NULL DEFAULT 0, -- wrong PINs in a row (reset by a right one)
  locked_until INTEGER NOT NULL DEFAULT 0, -- no PIN tries accepted before this time (ms)
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

-- One row per device signed in as the player. The device keeps the token;
-- only its hash is stored. Lets a phone sync without typing the PIN again.
CREATE TABLE IF NOT EXISTS tokens (
  token_hash   TEXT NOT NULL UNIQUE,
  player_id    TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  used_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_player ON tokens (player_id);

-- The latest copy of each player's progress (the game's own save file).
CREATE TABLE IF NOT EXISTS saves (
  player_id    TEXT NOT NULL UNIQUE,
  bundle       TEXT NOT NULL,              -- JSON, at most 64 KB
  progress     REAL NOT NULL,              -- "how far along" \u2014 a copy with less progress never replaces one with more
  rev          INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
`;

// src/worker.js
var PLAYER_ID = /^[A-Za-z0-9-]{16,64}$/;
var MAX_BUNDLE = 64 * 1024;
var PIN_TRIES = 5;
var LOCK_SHORT = 15 * 60 * 1e3;
var LOCK_LONG = 24 * 60 * 60 * 1e3;
function corsHeaders(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes("*") || allowed.includes(origin);
  return ok ? {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  } : { Vary: "Origin" };
}
__name(corsHeaders, "corsHeaders");
function json(req, env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(req, env) }
  });
}
__name(json, "json");
async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex, "sha256Hex");
function randomB64(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(randomB64, "randomB64");
var newToken = /* @__PURE__ */ __name(() => randomB64(32), "newToken");
var enc = new TextEncoder();
var keyCache = /* @__PURE__ */ new Map();
async function pinHash(env, salt, pin) {
  let key = keyCache.get(env.PIN_PEPPER);
  if (!key) {
    key = await crypto.subtle.importKey("raw", enc.encode(env.PIN_PEPPER), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(env.PIN_PEPPER, key);
  }
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${salt}:${pin}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(pinHash, "pinHash");
function pepperProblem(env) {
  const v = env.PIN_PEPPER;
  if (v === void 0) return "missing";
  if (typeof v !== "string") return "not_text";
  if (v.length < 20) return "too_short";
  if (/paste-a-long-random-secret/.test(v)) return "example_value";
  return "";
}
__name(pepperProblem, "pepperProblem");
var pepperReady = /* @__PURE__ */ __name((env) => pepperProblem(env) === "", "pepperReady");
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
__name(same, "same");
var isUnique = /* @__PURE__ */ __name((e, col) => /UNIQUE constraint failed/i.test(String(e && e.message)) && (!col || String(e.message).includes(col)), "isUnique");
async function readBody(req, limit = 2048) {
  const text = await req.text();
  if (text.length > limit) throw new Error("too large");
  const b = JSON.parse(text);
  if (!b || typeof b !== "object") throw new Error("bad body");
  return b;
}
__name(readBody, "readBody");
async function addToken(env, playerId) {
  const token = newToken();
  const now = Date.now();
  await env.DB.prepare("INSERT INTO tokens (token_hash, player_id, created_at, used_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), playerId, now, now).run();
  return token;
}
__name(addToken, "addToken");
async function who(env, playerId, token) {
  if (!PLAYER_ID.test(String(playerId || "")) || typeof token !== "string" || token.length < 20) return null;
  const row = await env.DB.prepare("SELECT player_id FROM tokens WHERE token_hash = ?").bind(await sha256Hex(token)).first();
  if (!row || row.player_id !== playerId) return null;
  return env.DB.prepare("SELECT norm, display, player_id FROM handles WHERE player_id = ?").bind(playerId).first();
}
__name(who, "who");
async function savedCopy(env, playerId) {
  return env.DB.prepare("SELECT bundle, progress, rev FROM saves WHERE player_id = ?").bind(playerId).first();
}
__name(savedCopy, "savedCopy");
var TABLES = ["handles", "tokens", "saves"];
var isMissingSchema = /* @__PURE__ */ __name((e) => /no such table/i.test(String(e && (e.message || e))), "isMissingSchema");
var schemaStatements = /* @__PURE__ */ __name(() => SCHEMA_SQL.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(";").map((x) => x.trim()).filter(Boolean), "schemaStatements");
async function ensureSchema(env) {
  for (const q of schemaStatements()) await env.DB.prepare(q).run();
}
__name(ensureSchema, "ensureSchema");
async function dbState(env) {
  if (!env.DB || typeof env.DB.prepare !== "function") return "no_binding";
  try {
    const r = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${TABLES.map(() => "?").join(", ")})`).bind(...TABLES).all();
    return (r.results || []).length === TABLES.length ? "ok" : "missing_tables";
  } catch (e) {
    console.error("LongDrive health: database check failed:", e && e.message);
    return "error";
  }
}
__name(dbState, "dbState");
var worker_default = {
  async fetch(req, env) {
    const spare = req.method === "POST" ? req.clone() : null;
    try {
      return await handle(req, env);
    } catch (e) {
      if (isMissingSchema(e) && env.DB) {
        try {
          console.warn("LongDrive: database tables missing \u2014 creating them from migrations/0001_init.sql");
          await ensureSchema(env);
          return await handle(spare || req, env);
        } catch (e2) {
          console.error("LongDrive: request failed after creating tables:", e2 && e2.message);
        }
      } else {
        console.error("LongDrive: request failed:", e && e.message);
      }
      return json(req, env, 500, { error: "server", message: "Server problem \u2014 try again." });
    }
  }
};
async function handle(req, env) {
  {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    const path = url.pathname.replace(/\/+$/, "");
    const now = Date.now();
    const deny = /* @__PURE__ */ __name(() => json(req, env, 403, { error: "token", message: "Sign in again with your name and PIN." }), "deny");
    const notReady = /* @__PURE__ */ __name(() => json(req, env, 503, { error: "setup", message: "Names can\u2019t be reserved right now \u2014 try again later." }), "notReady");
    async function checkPin(row, pinRaw) {
      if (row.locked_until > now) {
        return json(req, env, 429, { error: "locked", retryAfterSec: Math.ceil((row.locked_until - now) / 1e3), message: "Too many wrong PINs \u2014 try again later." });
      }
      const p = String(pinRaw == null ? "" : pinRaw).trim();
      if (/^\d{4}$/.test(p) && same(await pinHash(env, row.pin_salt, p), row.pin_hash)) {
        if (row.pin_fails) await env.DB.prepare("UPDATE handles SET pin_fails = 0, locked_until = 0 WHERE player_id = ?").bind(row.player_id).run();
        return null;
      }
      const fails = row.pin_fails + 1;
      const lock = fails % PIN_TRIES === 0 ? now + (fails === PIN_TRIES ? LOCK_SHORT : LOCK_LONG) : 0;
      await env.DB.prepare("UPDATE handles SET pin_fails = ?, locked_until = ? WHERE player_id = ?").bind(fails, lock, row.player_id).run();
      if (lock) return json(req, env, 429, { error: "locked", retryAfterSec: Math.ceil((lock - now) / 1e3), message: "Too many wrong PINs \u2014 try again later." });
      return json(req, env, 403, { error: "pin", triesLeft: PIN_TRIES - fails % PIN_TRIES, message: "Wrong PIN." });
    }
    __name(checkPin, "checkPin");
    try {
      if (req.method === "GET" && path === "/v1/health") {
        let db = await dbState(env);
        if (db === "missing_tables") {
          try {
            await ensureSchema(env);
            db = await dbState(env);
          } catch (e) {
            console.error("LongDrive health: creating tables failed:", e && e.message);
          }
        }
        const pin = pepperReady(env);
        const out = { ok: true, ready: pin && db === "ok", pin, db };
        if (!pin) out.pinProblem = pepperProblem(env);
        if (env.CF_VERSION_METADATA && env.CF_VERSION_METADATA.id) out.version = String(env.CF_VERSION_METADATA.id).slice(0, 8);
        return json(req, env, 200, out);
      }
      if (req.method === "POST" && ["/v1/handles", "/v1/pin", "/v1/restore", "/v1/account/delete"].includes(path) && !pepperReady(env)) return notReady();
      const m = /^\/v1\/handles\/([^/]+)$/.exec(path);
      if (req.method === "GET" && m && m[1] !== "rename") {
        const v = validateHandle(decodeURIComponent(m[1]));
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const row = await env.DB.prepare("SELECT 1 FROM handles WHERE norm = ?").bind(v.norm).first();
        return json(req, env, 200, { available: !row, handle: v.handle, norm: v.norm });
      }
      if (req.method === "POST" && path === "/v1/handles") {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const p = validatePin(b.pin);
        if (!p.ok) return json(req, env, 400, { error: p.code, message: p.message });
        if (!PLAYER_ID.test(String(b.playerId || ""))) return json(req, env, 400, { error: "player", message: "Bad player id." });
        const salt = randomB64(16);
        try {
          await env.DB.prepare("INSERT INTO handles (norm, display, player_id, pin_salt, pin_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(v.norm, v.handle, b.playerId, salt, await pinHash(env, salt, p.pin), now, now).run();
        } catch (e) {
          if (isUnique(e, "norm")) return json(req, env, 409, { error: "taken", message: "That name is taken \u2014 try another." });
          if (isUnique(e, "player_id")) return json(req, env, 409, { error: "player_exists", message: "This device already has a name." });
          throw e;
        }
        const token = await addToken(env, b.playerId);
        return json(req, env, 201, { handle: v.handle, norm: v.norm, playerId: b.playerId, token });
      }
      if (req.method === "POST" && path === "/v1/handles/rename") {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        try {
          await env.DB.prepare("UPDATE handles SET norm = ?, display = ?, updated_at = ? WHERE player_id = ?").bind(v.norm, v.handle, now, me.player_id).run();
        } catch (e) {
          if (isUnique(e, "norm")) return json(req, env, 409, { error: "taken", message: "That name is taken \u2014 try another." });
          throw e;
        }
        return json(req, env, 200, { handle: v.handle, norm: v.norm });
      }
      if (req.method === "POST" && path === "/v1/pin") {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const p = validatePin(b.pin);
        if (!p.ok) return json(req, env, 400, { error: p.code, message: p.message });
        const salt = randomB64(16);
        await env.DB.prepare("UPDATE handles SET pin_salt = ?, pin_hash = ?, pin_fails = 0, locked_until = 0, updated_at = ? WHERE player_id = ?").bind(salt, await pinHash(env, salt, p.pin), now, me.player_id).run();
        return json(req, env, 200, { ok: true });
      }
      if (req.method === "POST" && path === "/v1/restore") {
        const b = await readBody(req);
        const v = validateHandle(b.handle);
        if (!v.ok) return json(req, env, 400, { error: v.code, message: v.message });
        const row = await env.DB.prepare("SELECT * FROM handles WHERE norm = ?").bind(v.norm).first();
        if (!row) return json(req, env, 404, { error: "unknown", message: "No driver with that name." });
        const bad = await checkPin(row, b.pin);
        if (bad) return bad;
        const token = await addToken(env, row.player_id);
        const s = await savedCopy(env, row.player_id);
        return json(req, env, 200, { handle: row.display, norm: row.norm, playerId: row.player_id, token, bundle: s ? s.bundle : null, rev: s ? s.rev : 0 });
      }
      if (req.method === "POST" && path === "/v1/save") {
        const b = await readBody(req, MAX_BUNDLE + 1024);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        if (typeof b.bundle !== "string" || b.bundle.length > MAX_BUNDLE) return json(req, env, 400, { error: "bundle" });
        const progress = Number(b.progress);
        if (!Number.isFinite(progress) || progress < 0) return json(req, env, 400, { error: "progress" });
        const baseRev = Number.isInteger(b.baseRev) && b.baseRev >= 0 ? b.baseRev : -1;
        const cur = await savedCopy(env, me.player_id);
        if (cur && baseRev !== cur.rev) return json(req, env, 409, { error: "stale", bundle: cur.bundle, rev: cur.rev });
        if (cur && cur.progress > progress) return json(req, env, 409, { error: "behind", bundle: cur.bundle, rev: cur.rev });
        const rev = (cur ? cur.rev : 0) + 1;
        const w = cur ? await env.DB.prepare("UPDATE saves SET bundle = ?, progress = ?, rev = ?, updated_at = ? WHERE player_id = ? AND rev = ?").bind(b.bundle, progress, rev, now, me.player_id, cur.rev).run() : await env.DB.prepare("INSERT OR IGNORE INTO saves (player_id, bundle, progress, rev, updated_at) VALUES (?, ?, ?, ?, ?)").bind(me.player_id, b.bundle, progress, rev, now).run();
        if (!w.meta || !w.meta.changes) {
          const now2 = await savedCopy(env, me.player_id);
          return json(req, env, 409, { error: "stale", bundle: now2 ? now2.bundle : null, rev: now2 ? now2.rev : 0 });
        }
        return json(req, env, 200, { rev });
      }
      if (req.method === "POST" && path === "/v1/load") {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const s = await savedCopy(env, me.player_id);
        return json(req, env, 200, { handle: me.display, norm: me.norm, bundle: s ? s.bundle : null, rev: s ? s.rev : 0 });
      }
      if (req.method === "POST" && path === "/v1/account/delete") {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const row = await env.DB.prepare("SELECT * FROM handles WHERE player_id = ?").bind(me.player_id).first();
        const bad = await checkPin(row, b.pin);
        if (bad) return bad;
        await env.DB.batch([
          env.DB.prepare("DELETE FROM saves WHERE player_id = ?").bind(me.player_id),
          env.DB.prepare("DELETE FROM tokens WHERE player_id = ?").bind(me.player_id),
          env.DB.prepare("DELETE FROM handles WHERE player_id = ?").bind(me.player_id)
        ]);
        return json(req, env, 200, { ok: true });
      }
      return json(req, env, 404, { error: "not_found" });
    } catch (e) {
      if (e instanceof SyntaxError || /too large|bad body/.test(String(e && e.message))) return json(req, env, 400, { error: "bad_request" });
      throw e;
    }
  }
}
__name(handle, "handle");
export {
  worker_default as default
};
