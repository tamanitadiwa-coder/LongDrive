-- LongDrive global leaderboard (v0.8.0). Additive: no existing table changes.

-- One row per ranked driver: their best single runs. Ranked by best_distance,
-- then best_score, then whoever got there first (best_at). The driver's name
-- is NOT copied here: it is read from `handles`, so renames show at once and
-- a deleted account disappears from the ranking with its row.
CREATE TABLE IF NOT EXISTS leaderboard (
  player_id     TEXT NOT NULL UNIQUE,
  best_distance INTEGER NOT NULL,          -- metres, longest single run
  best_score    INTEGER NOT NULL,          -- highest single-run score (tie-breaker)
  best_car      TEXT NOT NULL DEFAULT '',  -- car driven on the longest run
  runs          INTEGER NOT NULL DEFAULT 0, -- completed runs
  best_at       INTEGER NOT NULL,          -- server time the current best distance was set
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS leaderboard_rank ON leaderboard (best_distance DESC, best_score DESC, best_at ASC);

-- Every accepted run, so the same run can never count twice and two runs of
-- one driver can never overlap in time. Only numbers — nothing personal.
CREATE TABLE IF NOT EXISTS run_submissions (
  player_id   TEXT NOT NULL,
  run_id      TEXT NOT NULL,
  started_at  INTEGER NOT NULL,            -- from the run id (the game's clock at the start)
  ended_at    INTEGER NOT NULL,
  distance    INTEGER NOT NULL,
  score       INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  UNIQUE (player_id, run_id)
);
CREATE INDEX IF NOT EXISTS run_submissions_time ON run_submissions (player_id, ended_at);
CREATE INDEX IF NOT EXISTS run_submissions_recv ON run_submissions (player_id, received_at);
