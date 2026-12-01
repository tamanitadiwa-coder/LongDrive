-- LongDrive handle registry (Cloudflare D1 / SQLite).
-- Uniqueness is enforced HERE, by the database, not by the game:
-- two players claiming the same name at the same moment cannot both succeed.

CREATE TABLE IF NOT EXISTS handles (
  norm        TEXT NOT NULL UNIQUE,        -- lower-case, separators removed (see js/core/handle-rules.js)
  display     TEXT NOT NULL,               -- as the player typed it, e.g. Night_Rider
  player_id   TEXT NOT NULL UNIQUE,        -- random id created on the player's device
  token_hash  TEXT NOT NULL,               -- SHA-256 of the secret the device keeps (needed to rename)
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
