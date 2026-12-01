# LongDrive handle registry

Makes player names (handles) unique for **everyone**, not just on one phone.
A tiny Cloudflare Worker with a Cloudflare D1 (SQLite) database.

**Status: written and tested locally, NOT deployed.** Until it is deployed
and its address is put in `js/config.js` (`CONFIG.online.handleApi`), the
game keeps names on the player's device only and says so on screen.

## Why this option
- **Free:** Workers Free plan — 100,000 requests/day; D1 on the free plan —
  5 million rows read and 100,000 rows written per day, 500 MB per database
  (checked against Cloudflare's docs, December 2026). One registration is
  one row written, so this is far beyond launch needs. If a daily limit is
  ever hit, requests fail until midnight UTC and the game says it couldn't
  check the name — it never claims success. The free plan is not idle-paused.
- **Real uniqueness:** `schema.sql` has `UNIQUE` constraints, so the database
  itself refuses a second copy of a name — even if two players press
  Confirm at the same instant. Checks in the game are only a convenience.
- **No secrets in the game:** the database is attached to the Worker inside
  Cloudflare. The game only knows the Worker's public address.
- Grows into the later features (cloud saves, leaderboards) on the same stack.

## Deploy (about 10 minutes, once)
1. Create a free account at <https://dash.cloudflare.com/sign-up>.
2. On your PC (Node.js installed): `npm install -g wrangler`, then `wrangler login`.
3. In this folder:
   ```
   wrangler d1 create longdrive-handles          # prints a database_id
   copy wrangler.toml.example wrangler.toml      # (cp on Mac/Linux) — paste the id into it
   wrangler d1 execute longdrive-handles --remote --file=schema.sql
   wrangler deploy                               # prints https://longdrive-handles.<you>.workers.dev
   ```
4. In `js/config.js` set `online.handleApi` to that address, bump the version
   (see the release rule in `sw.js`), commit and push.
5. Check it: open `https://longdrive-handles.<you>.workers.dev/v1/health` → `{"ok":true}`.

## API
| | |
|---|---|
| `GET /v1/handles/:name` | `{ available }` — advisory only |
| `POST /v1/handles` `{ handle, playerId }` | `201 { handle, token }` · `409 taken` · `409 player_exists` |
| `POST /v1/handles/rename` `{ handle, playerId, token }` | `200` · `409 taken` · `403` wrong token |

Rules (length, characters, reserved/offensive words, case- and
separator-insensitive uniqueness) live in `js/core/handle-rules.js`, shared
with the game so both always agree.

## Local testing
`node backend/handles/dev-server.mjs` runs this exact worker against a real
SQLite database on <http://localhost:8787>. `node tests/backend_test.mjs`
checks the rules, duplicates, a 25-way race for one name, renames and CORS.

## Not included yet (later stages)
Rate limiting beyond Cloudflare's defaults, account recovery on a new phone,
cloud saves, leaderboards, score validation.
