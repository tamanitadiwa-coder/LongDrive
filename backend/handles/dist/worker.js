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
var SCHEMA_SQL = "-- LongDrive online registry (Cloudflare D1 / SQLite): driver names, PINs and\n-- cloud copies of progress.\n-- Uniqueness is enforced HERE, by the database, not by the game:\n-- two players claiming the same name at the same moment cannot both succeed.\n\nCREATE TABLE IF NOT EXISTS handles (\n  norm         TEXT NOT NULL UNIQUE,       -- lower-case, separators removed (see js/core/handle-rules.js)\n  display      TEXT NOT NULL,              -- as the player typed it, e.g. Night_Rider\n  player_id    TEXT NOT NULL UNIQUE,       -- random id created on the player's first device\n  pin_salt     TEXT NOT NULL,              -- random, per player\n  pin_hash     TEXT NOT NULL,              -- SHA-256(salt + ':' + PIN); the PIN itself is never stored\n  pin_fails    INTEGER NOT NULL DEFAULT 0, -- wrong PINs in a row (reset by a right one)\n  locked_until INTEGER NOT NULL DEFAULT 0, -- no PIN tries accepted before this time (ms)\n  created_at   INTEGER NOT NULL,\n  updated_at   INTEGER NOT NULL\n);\n\n-- One row per device signed in as the player. The device keeps the token;\n-- only its hash is stored. Lets a phone sync without typing the PIN again.\nCREATE TABLE IF NOT EXISTS tokens (\n  token_hash   TEXT NOT NULL UNIQUE,\n  player_id    TEXT NOT NULL,\n  created_at   INTEGER NOT NULL,\n  used_at      INTEGER NOT NULL\n);\nCREATE INDEX IF NOT EXISTS tokens_player ON tokens (player_id);\n\n-- The latest copy of each player's progress (the game's own save file).\nCREATE TABLE IF NOT EXISTS saves (\n  player_id    TEXT NOT NULL UNIQUE,\n  bundle       TEXT NOT NULL,              -- JSON, at most 64 KB\n  progress     REAL NOT NULL,              -- \"how far along\" \u2014 a copy with less progress never replaces one with more\n  rev          INTEGER NOT NULL,\n  updated_at   INTEGER NOT NULL\n);\n\n-- LongDrive global leaderboard (v0.8.0). Additive: no existing table changes.\n\n-- One row per ranked driver: their best single runs. Ranked by best_distance,\n-- then best_score, then whoever got there first (best_at). The driver's name\n-- is NOT copied here: it is read from `handles`, so renames show at once and\n-- a deleted account disappears from the ranking with its row.\nCREATE TABLE IF NOT EXISTS leaderboard (\n  player_id     TEXT NOT NULL UNIQUE,\n  best_distance INTEGER NOT NULL,          -- metres, longest single run\n  best_score    INTEGER NOT NULL,          -- highest single-run score (tie-breaker)\n  best_car      TEXT NOT NULL DEFAULT '',  -- car driven on the longest run\n  runs          INTEGER NOT NULL DEFAULT 0, -- completed runs\n  best_at       INTEGER NOT NULL,          -- server time the current best distance was set\n  updated_at    INTEGER NOT NULL\n);\nCREATE INDEX IF NOT EXISTS leaderboard_rank ON leaderboard (best_distance DESC, best_score DESC, best_at ASC);\n\n-- Every accepted run, so the same run can never count twice and two runs of\n-- one driver can never overlap in time. Only numbers \u2014 nothing personal.\nCREATE TABLE IF NOT EXISTS run_submissions (\n  player_id   TEXT NOT NULL,\n  run_id      TEXT NOT NULL,\n  started_at  INTEGER NOT NULL,            -- from the run id (the game's clock at the start)\n  ended_at    INTEGER NOT NULL,\n  distance    INTEGER NOT NULL,\n  score       INTEGER NOT NULL,\n  received_at INTEGER NOT NULL,\n  UNIQUE (player_id, run_id)\n);\nCREATE INDEX IF NOT EXISTS run_submissions_time ON run_submissions (player_id, ended_at);\nCREATE INDEX IF NOT EXISTS run_submissions_recv ON run_submissions (player_id, received_at);\n";

// src/run-rules.js
var RULES = Object.freeze({
  startSpeed: 30,
  // CONFIG.player.startSpeed (m/s)
  maxSpeed: 58,
  // CONFIG.player.maxSpeed
  rampSec: 95,
  // CONFIG.player.rampSec
  pointsPerMetre: 1,
  // CONFIG.scoring.pointsPerMetre
  nearMissBase: 50,
  // CONFIG.scoring.nearMissBase
  maxCombo: 20,
  // CONFIG.scoring.maxCombo
  carIds: Object.freeze(["coupe", "veloce", "furia", "atlas", "kestrel"]),
  // CONFIG GARAGE.cars ids
  maxRunSec: 3 * 3600,
  // longer than any plausible run
  minNearMissGapSec: 0.2,
  // traffic spawns ≥ 0.40 s apart, at most 2 side by side
  maxAgeMs: 30 * 24 * 3600 * 1e3,
  // offline runs can be sent up to 30 days later
  maxClockAheadMs: 10 * 60 * 1e3,
  // phone clock may run a little fast
  distanceTolerance: 0.01,
  // 1 % + 5 m (fixed 60 Hz steps, rounding)
  distanceSlackM: 5
});
function distanceAt(T, R = RULES) {
  const s = R.startSpeed, m = R.maxSpeed, r = R.rampSec;
  return s * T + (m - s) * (T - r * (1 - Math.exp(-T / r)));
}
__name(distanceAt, "distanceAt");
function runStartMs(runId) {
  const m = /^([0-9a-z]{6,12})-[0-9a-z]{1,12}$/.exec(String(runId || ""));
  return m ? parseInt(m[1], 36) : NaN;
}
__name(runStartMs, "runStartMs");
var int = /* @__PURE__ */ __name((v) => Number.isInteger(v) && v >= 0, "int");
function checkRun(run, now = Date.now(), R = RULES) {
  const bad = /* @__PURE__ */ __name((code, message) => ({ ok: false, code, message }), "bad");
  if (!run || typeof run !== "object") return bad("malformed", "Bad run.");
  const { id, distance, score, timeSec, endedAt, nearMisses, bestCombo, car } = run;
  const startedAt = runStartMs(id);
  if (!Number.isFinite(startedAt)) return bad("malformed", "Bad run id.");
  if (![distance, score, nearMisses, bestCombo].every(int)) return bad("malformed", "Bad numbers.");
  if (typeof timeSec !== "number" || !Number.isFinite(timeSec) || timeSec <= 0 || timeSec > R.maxRunSec) return bad("time", "Impossible run time.");
  if (!int(endedAt)) return bad("malformed", "Bad end time.");
  if (typeof car !== "string" || !R.carIds.includes(car)) return bad("car", "Unknown car.");
  if (endedAt > now + R.maxClockAheadMs || startedAt > now + R.maxClockAheadMs) return bad("clock", "Run is from the future.");
  if (endedAt < now - R.maxAgeMs) return bad("old", "Run is too old to rank.");
  if (endedAt + 2e3 < startedAt + timeSec * 1e3) return bad("time", "Run ended before its driving time was up.");
  const expect = distanceAt(timeSec, R);
  if (Math.abs(distance - expect) > expect * R.distanceTolerance + R.distanceSlackM) return bad("distance", "Distance doesn\u2019t match the run time.");
  const N = nearMisses, C = bestCombo;
  if (N > Math.ceil(timeSec / R.minNearMissGapSec)) return bad("near", "Too many near misses for the run time.");
  if (N === 0 ? C !== 0 : C < 1 || C > Math.min(N, R.maxCombo)) return bad("combo", "Combo doesn\u2019t match the near misses.");
  const bonus = score - distance * R.pointsPerMetre;
  const b = R.nearMissBase;
  let min = 0, max = 0;
  for (let i = 1; i <= C; i++) min += b * (i + 1);
  min += b * 2 * (N - C);
  for (let i = 1; i <= N; i++) max += b * (Math.min(i, C) + 1);
  const rem = (bonus % b + b) % b;
  if (bonus < min - 1 || bonus > max + 1 || rem > 1 && rem < b - 1) return bad("score", "Score doesn\u2019t match the run.");
  const careerRuns = Number.isInteger(run.careerRuns) && run.careerRuns >= 0 && run.careerRuns <= 1e6 ? run.careerRuns : 0;
  return { ok: true, run: { id: String(id), startedAt, endedAt, timeSec, distance, score, nearMisses: N, bestCombo: C, car, careerRuns } };
}
__name(checkRun, "checkRun");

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
var RUNS_PER_MINUTE = 30;
var BOARD_MAX_LIMIT = 100;
var BOARD_MAX_OFFSET = 1e5;
var BOARD_CACHE_MS = 2e4;
var boardCache = /* @__PURE__ */ new Map();
var ORDER = "l.best_distance DESC, l.best_score DESC, l.best_at ASC";
var ROW = "h.display AS name, l.best_distance AS distance, l.best_score AS score, l.runs AS runs, l.best_car AS car";
async function rankOf(env, e) {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM leaderboard WHERE best_distance > ?1 OR (best_distance = ?1 AND (best_score > ?2 OR (best_score = ?2 AND best_at < ?3)))"
  ).bind(e.best_distance, e.best_score, e.best_at).first();
  return (r ? r.n : 0) + 1;
}
__name(rankOf, "rankOf");
async function boardEntry(env, playerId) {
  return env.DB.prepare("SELECT best_distance, best_score, best_car, runs, best_at FROM leaderboard WHERE player_id = ?").bind(playerId).first();
}
__name(boardEntry, "boardEntry");
async function boardTotal(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM leaderboard").first();
  return r ? r.n : 0;
}
__name(boardTotal, "boardTotal");
async function boardPage(env, offset, limit) {
  const r = await env.DB.prepare(`SELECT ${ROW} FROM leaderboard l JOIN handles h ON h.player_id = l.player_id ORDER BY ${ORDER} LIMIT ? OFFSET ?`).bind(limit, offset).all();
  return (r.results || []).map((x, i) => ({ rank: offset + i + 1, name: x.name, distance: x.distance, score: x.score, runs: x.runs, car: x.car }));
}
__name(boardPage, "boardPage");
async function savedCopy(env, playerId) {
  return env.DB.prepare("SELECT bundle, progress, rev FROM saves WHERE player_id = ?").bind(playerId).first();
}
__name(savedCopy, "savedCopy");
var TABLES = ["handles", "tokens", "saves", "leaderboard", "run_submissions"];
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
        boardCache.clear();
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
      if (req.method === "POST" && path === "/v1/runs") {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const c = checkRun(b.run, now);
        if (!c.ok) return json(req, env, 422, { error: c.code, message: c.message });
        const run = c.run, pid = me.player_id;
        const before = await boardEntry(env, pid);
        const standing = /* @__PURE__ */ __name(async (extra) => {
          const after2 = await boardEntry(env, pid);
          const total = await boardTotal(env);
          return json(req, env, 200, { total, after: after2 && { distance: after2.best_distance, score: after2.best_score, runs: after2.runs, car: after2.best_car, rank: await rankOf(env, after2) }, ...extra });
        }, "standing");
        if (await env.DB.prepare("SELECT 1 FROM run_submissions WHERE player_id = ? AND run_id = ?").bind(pid, run.id).first()) {
          return standing({ accepted: false, duplicate: true });
        }
        const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM run_submissions WHERE player_id = ? AND received_at > ?").bind(pid, now - 6e4).first();
        if (recent && recent.n >= RUNS_PER_MINUTE) return json(req, env, 429, { error: "slow_down", retryAfterSec: 60, message: "Too many runs at once \u2014 try again in a minute." });
        const clash = await env.DB.prepare("SELECT 1 FROM run_submissions WHERE player_id = ? AND started_at < ? AND ended_at > ? LIMIT 1").bind(pid, run.endedAt - 1e3, run.startedAt + 1e3).first();
        if (clash) return json(req, env, 409, { error: "overlap", message: "This run overlaps another of your runs." });
        const top = await env.DB.prepare("SELECT best_distance FROM leaderboard ORDER BY best_distance DESC LIMIT 1").first();
        const rankBefore = before ? await rankOf(env, before) : null;
        const ins = await env.DB.prepare("INSERT OR IGNORE INTO run_submissions (player_id, run_id, started_at, ended_at, distance, score, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(pid, run.id, run.startedAt, run.endedAt, run.distance, run.score, now).run();
        if (!ins.meta || !ins.meta.changes) return standing({ accepted: false, duplicate: true });
        await env.DB.prepare(
          "INSERT INTO leaderboard (player_id, best_distance, best_score, best_car, runs, best_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(player_id) DO UPDATE SET best_car = CASE WHEN excluded.best_distance > leaderboard.best_distance THEN excluded.best_car ELSE leaderboard.best_car END, best_at = CASE WHEN excluded.best_distance > leaderboard.best_distance THEN excluded.best_at ELSE leaderboard.best_at END, best_distance = MAX(leaderboard.best_distance, excluded.best_distance), best_score = MAX(leaderboard.best_score, excluded.best_score), runs = MAX(leaderboard.runs + 1, excluded.runs), updated_at = excluded.updated_at"
        ).bind(pid, run.distance, run.score, run.car, Math.max(1, run.careerRuns), now, now).run();
        const after = await boardEntry(env, pid);
        const rankAfter = await rankOf(env, after);
        const improvedDistance = !before || after.best_distance > before.best_distance;
        boardCache.clear();
        return json(req, env, 200, {
          accepted: true,
          duplicate: false,
          run: { distance: run.distance, score: run.score },
          before: before && { distance: before.best_distance, score: before.best_score, rank: rankBefore },
          after: { distance: after.best_distance, score: after.best_score, runs: after.runs, car: after.best_car, rank: rankAfter },
          improvedDistance,
          improvedScore: !before || after.best_score > before.best_score,
          top100: rankAfter <= 100 && (rankBefore == null || rankBefore > 100),
          worldRecord: improvedDistance && rankAfter === 1 && run.distance > (top ? top.best_distance : 0),
          total: await boardTotal(env)
        });
      }
      if (req.method === "GET" && path === "/v1/leaderboard") {
        const offset = Math.min(BOARD_MAX_OFFSET, Math.max(0, parseInt(url.searchParams.get("offset"), 10) || 0));
        const limit = Math.min(BOARD_MAX_LIMIT, Math.max(1, parseInt(url.searchParams.get("limit"), 10) || BOARD_MAX_LIMIT));
        const key = `${offset}:${limit}`;
        let hit = boardCache.get(key);
        if (!hit || now - hit.at > BOARD_CACHE_MS) {
          hit = { at: now, body: { total: await boardTotal(env), offset, rows: await boardPage(env, offset, limit), at: now } };
          boardCache.set(key, hit);
          if (boardCache.size > 50) boardCache.delete(boardCache.keys().next().value);
        }
        const r = json(req, env, 200, hit.body);
        r.headers.set("Cache-Control", "public, max-age=20");
        return r;
      }
      if (req.method === "POST" && path === "/v1/leaderboard/me") {
        const b = await readBody(req);
        const me = await who(env, b.playerId, b.token);
        if (!me) return deny();
        const e = await boardEntry(env, me.player_id);
        const total = await boardTotal(env);
        if (!e) return json(req, env, 200, { total, me: null, around: [] });
        const rank = await rankOf(env, e);
        const start = Math.max(0, rank - 4);
        return json(req, env, 200, {
          total,
          me: { rank, name: me.display, distance: e.best_distance, score: e.best_score, runs: e.runs, car: e.best_car },
          around: await boardPage(env, start, 7)
        });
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
          env.DB.prepare("DELETE FROM leaderboard WHERE player_id = ?").bind(me.player_id),
          env.DB.prepare("DELETE FROM run_submissions WHERE player_id = ?").bind(me.player_id),
          env.DB.prepare("DELETE FROM handles WHERE player_id = ?").bind(me.player_id)
        ]);
        boardCache.clear();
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
