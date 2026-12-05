# LongDrive online registry — driver names, PINs and progress

Makes driver names unique for **everyone** and keeps each player's progress
online with their name, so it survives the phone losing the website's data.
The game stays fully playable offline; the online copy catches up later.

**Status: built and tested (locally, including Cloudflare's own runtime),
NOT deployed.** Until the Worker is deployed, checked with `check.html`, and
its address is put in `js/config.js` (`CONFIG.online.handleApi`), the game
keeps names and progress on the phone only and says so.

## Why it's needed
iPhone Safari deletes everything a website stored (localStorage, IndexedDB)
when the site hasn't been opened for 7 days of Safari use. A web page cannot
prevent this. Every `tamanitadiwa-coder.github.io/...` site also shares one
storage space. So the only reliable copy is one on a server.

## What it guarantees (each one has tests)
| Promise | How | Tests |
|---|---|---|
| An older copy can never overwrite newer server progress | Every upload names the server revision it last merged (`baseRev`). If the server has moved on, nothing is written: the phone gets the newer copy, merges, then uploads. The write itself is an atomic compare-and-swap, so two phones at the same instant can't both win. A copy with less progress is also refused. | `backend_test.mjs`, `live_test.mjs`, `test_sync.py` |
| Offline progress syncs safely | Each save records **each phone's own share** of the running totals (distance, score, runs, near misses). Combining two copies takes, per phone, the larger share and adds the shares up — so progress made on two phones, or offline, always adds up and is never counted twice. Records, cars and paints take the best of both. Uploads retry when the connection returns. | `test_sync.py` |
| PINs are never exposed | Stored only as HMAC-SHA256(secret, salt + PIN). The secret (`PIN_PEPPER`) lives in Cloudflare's secret store, not the database or code, so a copy of the database alone can't be used to try the 10,000 PINs. The PIN is never stored on the phone, never in the uploaded save, never returned, and only sent (over HTTPS) when claiming a name or signing in. 5 wrong tries → 15-minute lock, then 24 h per further 5. Without the secret the Worker refuses to accept PINs at all. | `backend_test.mjs`, `test_sync.py`, `test_identity.py` |
| Free Cloudflare services only | Workers Free + D1 (free) + Workers Builds (free). No paid product is used: no Durable Objects, no KV, no paid add-ons. | — |
| Existing players lose nothing | A player with a name kept only on their phone is asked (once a day, "Later" allowed) to reserve it with a PIN; all their progress is uploaded with it. | `test_sync.py`, `test_cloud.py` |

## Free limits (checked December 2026 — check Cloudflare's pricing pages again before launch)
- Workers Free: 100,000 requests a day, 10 ms CPU per request.
- D1 free: 5 million rows read and 100,000 rows written a day, 5 GB storage.
- Workers Builds free: 3,000 build minutes a month (a deploy takes ~1 minute).
- No card needed. If a daily limit is hit, uploads fail until midnight UTC
  and are retried; the copy on the phone is unaffected and the game never
  claims an upload it didn't make.
- Usage: about one upload per minute of play per player, plus one per run.

## Deploy from an iPhone (≈15 minutes, free)
See the step-by-step list in the LongDrive chat, or:
1. Make a long random secret: iPhone **Passwords** app → **+** → in the
   password field tap **Strong Password** → copy it. (Save that entry as
   "LongDrive PIN_PEPPER"; never change it later — every PIN would stop working.)
2. Sign up free at <https://dash.cloudflare.com/sign-up> (no card), verify the email.
3. Open this link in Safari:
   <https://deploy.workers.cloudflare.com/?url=https://github.com/tamanitadiwa-coder/LongDrive/tree/main/backend/handles>
   - Connect GitHub when asked (it makes a new repo in your account for the Worker).
   - Project (Worker) name `longdrive`, database `longdrive-handles-db` (these must match `wrangler.json`).
   - `PIN_PEPPER`: paste the secret. `ALLOWED_ORIGINS`: keep `https://tamanitadiwa-coder.github.io`.
   - Tap **Create and deploy**; wait for the build to finish (≈1–2 min).
4. Copy the Worker address (`https://longdrive.<you>.workers.dev`).
   Open `<address>/v1/health` → must show `{"ok":true,"ready":true,"pin":true,"db":"ok"}`.
   When `pin` is false, `pinProblem` says why: `missing` (the live version has no
   PIN_PEPPER), `not_text` (not a plain Secret), `too_short`, `example_value`;
   `version` names the deployed version that answered.
   `wrangler.json` lists PIN_PEPPER under `secrets.required`, so a deploy whose
   Worker lacks the secret FAILS with a clear error instead of going live.
   (`pin:false` → PIN_PEPPER missing from Settings → Variables and Secrets;
   `db:"no_binding"` → no D1 binding named `DB`; `db:"error"` → see the Worker's logs.)
5. Open `https://tamanitadiwa-coder.github.io/LongDrive/check.html?api=<address>`
   and tap **Run the check**. Every line must say PASS.
6. Send the address (and a screenshot of the check) to Claude, who switches
   the game on, re-runs the checks and releases a new version.

### Plan B (no deploy button)
Cloudflare dashboard → **Storage & databases → D1 → Create** (`longdrive-handles-db`)
→ **Console**: paste `migrations/0001_init.sql`, run. Then **Workers & Pages →
Create → Start with Hello World** (`longdrive`) → **Edit code**: replace
everything with `dist/worker.js` → **Deploy**. Then the Worker's **Settings →
Bindings → Add → D1 database**, variable name `DB`; **Settings → Variables and
secrets**: text `ALLOWED_ORIGINS` = `https://tamanitadiwa-coder.github.io`,
secret `PIN_PEPPER` = your secret. Continue at step 4.

## API
| | |
|---|---|
| `GET /v1/health` | `{ ok, ready, pin, db, pinProblem?, version }` — `pin`: secret set · `db`: `ok` / `no_binding` / `missing_tables` / `error` · `ready`: both |
| `GET /v1/handles/:name` | `{ available }` — advisory only |
| `POST /v1/handles` `{ handle, playerId, pin }` | `201 { handle, playerId, token }` · `409 taken` · `400` |
| `POST /v1/handles/rename` `{ handle, playerId, token }` | `200` · `409 taken` · `403` |
| `POST /v1/pin` `{ playerId, token, pin }` | `200` · `400` · `403` |
| `POST /v1/restore` `{ handle, pin }` | `200 { playerId, token, bundle, rev }` · `403 { triesLeft }` · `429 { retryAfterSec }` · `404` |
| `POST /v1/save` `{ playerId, token, bundle, progress, baseRev }` | `200 { rev }` · `409 stale/behind { bundle, rev }` · `403` |
| `POST /v1/load` `{ playerId, token }` | `200 { handle, bundle, rev }` · `403` |
| `POST /v1/account/delete` `{ playerId, token, pin }` | `200` — name freed, everything removed (including ranking rows and run records) |
| `POST /v1/runs` `{ playerId, token, run:{ id, distance, score, timeSec, nearMisses, bestCombo, endedAt, car, careerRuns } }` | `200 { accepted, duplicate, before, after:{distance,score,runs,car,rank}, improvedDistance, improvedScore, top100, worldRecord, total }` · `422 { reason }` impossible run · `409` overlaps another run · `429` too many · `403` |
| `GET /v1/leaderboard?offset=0&limit=100` | `200 { rows:[{rank,name,distance,score,runs,car}], total, at }` — names only, no ids; cached 20 s |
| `POST /v1/leaderboard/me` `{ playerId, token }` | `200 { total, me, around }` — your rank and the drivers next to you |

## Files
- `src/worker.js` — the Worker. `src/handle-rules.js` — generated copy of
  `js/core/handle-rules.js` (`tools/sync-handle-rules.sh`; a test fails if they differ).
- `migrations/` — database tables (`0001` names/saves, `0002_leaderboard.sql` ranking + run records; only adds tables, never drops or changes existing ones) (applied by `npm run deploy`). If a deploy skips
  that step, the Worker creates the same tables itself on first use (`src/schema.js`,
  generated by `tools/sync-schema.sh`; a test fails if it differs from the migration).
- `wrangler.json`, `package.json`, `.dev.vars.example` — what the deploy button reads.
- `dist/worker.js` — single-file build for plan B (`tools/build-worker-bundle.sh`).
- `check/registry-check.js` — end-to-end check used by `check.html` and `tests/live_test.mjs`.
- `src/run-rules.js` — the game's physics and scoring limits used to refuse impossible runs (a test checks they match `js/config.js`).
- `dev-server.mjs` — the same Worker on local SQLite, for the game's browser tests.

## Testing
- `node tests/backend_test.mjs` (and `LONGDRIVE_WORKER=dist …`): rules, races, PINs, pepper, lockout, revisions.
- `node tests/live_test.mjs`: the Worker in Cloudflare's runtime (`wrangler dev`, after `npm install` here).
  `LONGDRIVE_API=https://… node tests/live_test.mjs` runs the same checks against the deployed Worker.
- `node tests/leaderboard_test.mjs` (and `LONGDRIVE_WORKER=dist …`): ranking rules, ties, duplicates, impossible runs, privacy, deletion.
- `python3 tests/test_cloud.py`, `tests/test_sync.py`, `tests/test_leaderboard.py`: the whole journey in the game.

## Not included
PIN reset by email. Server-side replay of runs (scores are plausibility-checked, not proven).
