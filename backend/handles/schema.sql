-- LongDrive online registry (Cloudflare D1 / SQLite): driver names, PINs and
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
  progress     REAL NOT NULL,              -- "how far along" — a copy with less progress never replaces one with more
  rev          INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
