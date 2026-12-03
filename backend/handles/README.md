# LongDrive online registry — driver names, PINs and progress

Makes driver names unique for **everyone**, and keeps each player's progress
online with their name, so it survives the phone losing the website's data.

**Status: written and tested locally, NOT deployed.** Until it is deployed
and its address is put in `js/config.js` (`CONFIG.online.handleApi`), the
game keeps names and progress on the player's phone only and says so.

## Why it's needed
iPhone Safari deletes everything a website stored (localStorage, IndexedDB)
when the site hasn't been opened for 7 days of Safari use. A web page cannot
prevent this. Every `tamanitadiwa-coder.github.io/...` site also shares one
storage space with the others. So the only reliable copy is one on a server.

## How players use it
- **New driver:** name + 4-digit PIN. The name is theirs alone.
- **Progress:** uploaded after saves (at most once a minute), after every run
  and when the app is closed; fetched and merged at start-up. Nothing earned
  is ever lost: distances, records, cars and paints take the best of both
  copies, and an older copy can never replace one with more progress.
- **Phone lost its data / new phone:** "I've played before" → name + PIN →
  everything comes back.
- **Wrong PINs:** 5 tries, then the name is locked for 15 minutes; every
  further 5 wrong tries in a row lock it for 24 hours. Phones already signed
  in are not affected by a lock.
- **Forgotten PIN:** there is no email, so it can't be reset by the player.
  A phone that is still signed in can set a new one (Settings → Change PIN).
- Players who chose a name before this goes live are asked (once a day, with
  "Later") to reserve it with a PIN; their progress goes with it.

## Cost: free
Cloudflare Workers Free (100,000 requests a day) + D1 free (100,000 rows
written and 5 million read a day). One upload is one row written, and each
player uploads at most about once a minute while playing. If a daily limit
is ever hit, uploads fail until midnight UTC and are retried — the copy on
the phone is unaffected and the game never claims an upload it didn't make.
Check the current limits on Cloudflare's pricing pages before launch.

## Deploy (about 15 minutes, once — Windows PowerShell)
1. Create a free account at <https://dash.cloudflare.com/sign-up> (no card needed).
2. Install Node.js LTS from <https://nodejs.org> if it isn't installed.
3. In PowerShell:
   ```
   npm install -g wrangler
   wrangler login                                   # opens the browser: Allow
   cd <your LongDrive folder>\backend\handles
   wrangler d1 create longdrive-handles             # prints a database_id
   copy wrangler.toml.example wrangler.toml         # then paste the database_id into wrangler.toml
   wrangler d1 execute longdrive-handles --remote --file=schema.sql
   wrangler deploy                                  # prints https://longdrive-handles.<you>.workers.dev
   ```
4. Open `https://longdrive-handles.<you>.workers.dev/v1/health` — it should
   show `{"ok":true}`.
5. Put that address in `js/config.js` → `online.handleApi`, bump the version
   (release rule in `sw.js`), commit and push. (Or send the address to
   Claude and ask for this step.)

No secret ever goes into the game: the database is attached to the Worker
inside Cloudflare; the game only knows the Worker's public address.

## API
| | |
|---|---|
| `GET /v1/health` | `{ ok: true }` |
| `GET /v1/handles/:name` | `{ available }` — advisory only |
| `POST /v1/handles` `{ handle, playerId, pin }` | `201 { handle, playerId, token }` · `409 taken` · `400` bad name / PIN |
| `POST /v1/handles/rename` `{ handle, playerId, token }` | `200` · `409 taken` · `403` |
| `POST /v1/pin` `{ playerId, token, pin }` | `200` · `400` · `403` |
| `POST /v1/restore` `{ handle, pin }` | `200 { playerId, token, bundle }` · `403 { triesLeft }` · `429 { retryAfterSec }` · `404` |
| `POST /v1/save` `{ playerId, token, bundle, progress }` | `200 { rev }` · `409 behind { bundle }` · `403` |
| `POST /v1/load` `{ playerId, token }` | `200 { handle, bundle, rev }` · `403` |

Stored: names, salted SHA-256 hashes of PINs, SHA-256 hashes of device
tokens, and each player's latest save (≤ 64 KB). Name and PIN rules live in
`js/core/handle-rules.js`, shared with the game.

## Local testing
`node backend/handles/dev-server.mjs` runs this exact worker against a real
SQLite database on <http://localhost:8787>. `node tests/backend_test.mjs`
(rules, duplicates, a 25-way race, renames, PINs, lockout, saves, CORS) and
`python3 tests/test_cloud.py` (the whole journey in the game) use it.

## Not included
Leaderboards, score validation, PIN reset by email.
