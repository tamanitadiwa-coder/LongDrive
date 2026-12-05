# LongDrive tests

Automated checks for gameplay, Ghost, vehicles, input and offline behaviour.

| File | What it checks | How |
|---|---|---|
| `sim_test.mjs` | Fairness of traffic (40 × 4-min runs), difficulty, lane changes, collisions, strict near misses (genuine vs close vs ordinary vs collision, timing sweep, no duplicates), combos, every Ghost rule incl. the 3-4-5-6 requirement, progression, map continuity (road kept through Play / menu / restart; route never runs out) | Node, game code run headless, fixed 60 Hz |
| `test_longdrive.py` | Loading under `/LongDrive/`, versions, input, pause, storage, offline cache, updates | Chrome |
| `test_ghost.py` | Ghost earned through real near misses, HUD, activation, storage upgrades, persistence, save migration | Chrome |
| `test_gamepad.py` | Universal controller mapping: ✕/A Ghost (hold, no charge, paused, game over), D-pad/stick lanes, deadzone, debouncing, menu navigation without touch, several pads (DualShock-style + Xbox), non-standard mapping (hat D-pad), disconnect/reconnect, battery-friendly polling | Chrome + **simulated** gamepads |
| `test_vehicles.py` | Every vehicle × paint renders from the 3D sheets: sizes unchanged, hitbox inside the drawn car, lane fit, tail lights, paint, memory | Chrome |
| `test_audio.py` | Sound: playback audio session, sound-check panel + test buttons (tone reaches the output), diagnostics, nothing before the first tap, unlock, engine follows speed, pass-by/near-miss limits, Ghost sounds, pause/resume/restart/crash, volume/mute/persistence, backgrounding, output level | Chrome Web Audio (not an iPhone speaker) |
| `test_soundtrack.py` | Soundtrack: nothing before the first tap, one song streamed at a time, same song continues through menu/garage/run/crash/game over/restart/settings (no restarts, sampled every 100 ms), moods, skip + crossfade, shuffle bag (all three before a repeat, never twice in a row), reopen opens with a different song, music on/off resumes in place, five separate volumes, effects off, backgrounding, offline song cache + byte ranges, default mix level | Chrome (real AAC), not an iPhone |
| `test_identity.py` | Driver names: first-launch gate, validation, Suggest, no registry (honest local), real registry code on local SQLite (case/separator duplicates, one POST per confirm, rename), network failure, pending → verified, pending taken, offline, controller + keyboard | Chrome; registry not the deployed service |
| `test_saves.py` | Saves: verified "Progress saved", IndexedDB generations, recovery after storage loss, damaged/interrupted writes, export → restore on another device, full storage → "Unable to save", offline play + save, v0.5.0 save migration | Chrome IndexedDB, not Safari |
| `test_launch.py` | Public UI: no debug overlay (developer-only rules), Save LongDrive per platform + real install prompt, music fade-in / autoplay rules / OFF remembered, pause Back to Menu (Stay/Leave, progress) with touch, keyboard, controller | Chrome, emulated phones |
| `test_stage4.py` | Earned paints (locks, requirements, game-over announcement, persistence, restarts), showroom (24 views, rotation, floor light/reflection, frame time), vibration (Android-like phone, no-API iPhone-like, simulated controller rumble, setting), Ghost clean on new run and 5 restarts (pause mid-Ghost, after crash) with real near misses | Chrome; vibration SIMULATED |
| `test_polish.py` | Map stability (Play / pause → menu / crash → restart keep the road, resize and rotate mid-run, hidden → paused → resume, no script errors), real car sounds (manifest, start rev, crash recording, silence after leaving a run), files failing to load (missing scenery, one failed fetch retried, offline card with Try again), no developer UI or technical words in the public game | Chrome, emulated phones |
| `test_touch_save.py` | Steering feedback: touch-down pulse and one pulse per lane swipe, fired inside the touch event, nothing while a finger rests (Android-like phone); iPhone-like: no fake vibration support, hidden-switch tick requested inside the touch, on-screen ring + streak, frame time, keyboard still works; controller stick rumble (lane / edge bump). Automatic saving: real first launch + run, simulated long career, settings → menu → refresh → close and reopen, everything identical, nothing technical on screen | Chrome; vibration, rumble and iOS tick SIMULATED |
| `test_cloud.py` | Online names + progress: claim with PIN, upload after a run, another player can't take the name, phone data wiped (new browser profile) → "I've played before" → wrong PIN refused → right PIN restores everything, second phone merges new progress, change PIN, 5 wrong PINs lock, a pre-existing local player asked to reserve (and "Later"), registry unreachable | Chrome; real worker on local SQLite |
| `test_sync.py` | The five release checks for online progress: an older phone can't overwrite newer server progress; offline progress is ADDED when back online (per-phone shares); PIN stored nowhere on the phone / in the upload / in the database except as a keyed hash, sent only to claim and sign-in; existing players migrate everything; wiped phone gets it all back | Chrome; real worker on local SQLite; phones = browser profiles |
| `test_online.py` | The game connected to the Worker running in Cloudflare's own runtime (`wrangler dev`, empty local D1): register, game-over "Saved on this phone and online", Settings status, offline run (honest "on this phone" status, uploads when back), server unreachable mid-session and across a restart (nothing lost), second clean profile signs in and gets the same progress, two phones in conflict (older copy can't overwrite; both runs kept), account deletion (wrong PIN refused; name freed; local progress kept; other phone signed out) | Chrome + workerd; needs `npm install` in backend/handles |
| `test_leaderboard.py` | Global ranking in the game against the Worker in workerd: first ranked run, NEW PERSONAL BEST / NO IMPROVEMENT / rank messages, Ranking screen (own row marked), two drivers competing for #1 and a tie, offline run → "ranking pending" → ranked when back, offline Ranking shows the saved list, unreserved player asked to reserve, 102 seeded drivers → own row outside the Top 100, Esc closes, deleted driver disappears, no PIN/ids in the public list | Chrome + workerd |
| `leaderboard_test.mjs` | Ranking API (Node, src and dist): genuine runs, lower run doesn't lower the record, ties, Top 100 paging, own position outside the Top 100, invalid/duplicate/overlapping/unauthenticated runs, rate limit, concurrent submissions, deletion, privacy | real worker + migrations on SQLite |
| `live_test.mjs` (node) | End-to-end over HTTP in Cloudflare's own runtime (`wrangler dev`: workerd + local D1); with `LONGDRIVE_API=…` the same checks run against the deployed Worker (also `check.html`) | workerd + local D1 |
| `backend_test.mjs` | Name registry (Node): rules, duplicates, 25-way race for one name, rename, CORS, token hashing | real worker + schema on SQLite |
| `test_integration.py` | HUD layout on iPhone sizes, controller + touch together, Ghost in live traffic, heavy-traffic cost | Chrome |
| `storage_test.mjs` | Save migration v1 → v2 (everything kept, coupe owned, original kept), unreadable-save safety, cumulative distance, unlock thresholds, locked-car restrictions, paint/selection persistence, backup merge | Node |
| `test_garage.py` | Main menu, Garage (on-demand art, locked/owned states, paint, select, drive), the chosen car + paint in gameplay, distance after runs, unlock announcement, persistence, keyboard + controller navigation, offline Garage | Chrome + **simulated** gamepad |
| `test_opening.py` | TAMANY.TECH opening on every launch, offline, saved progress | Chrome |

Browser tests use emulated iPhone viewports in Chrome. They are **not** Safari, a physical iPhone or a physical DualShock 4.

## Setup (once)

```bash
pip install playwright
python -m playwright install chromium   # or set CHROME=/path/to/chrome
```

## Run

Serve the **parent** folder so the game lives at `/LongDrive/`, exactly like GitHub Pages:

```bash
cd ..                      # the folder that contains LongDrive/
python -m http.server 8000
```

In a second terminal, from the repository root:

```bash
sh tests/run-all.sh
```

Or run one at a time: `node tests/sim_test.mjs`, `python tests/test_ghost.py`, …

Optional environment variables:

- `LONGDRIVE_URL` sets the game address (default `http://localhost:8000/LongDrive/`).
- `CHROME` points to a Chrome binary.

Screenshots go to `tests/out/`, which is git-ignored.
`test_longdrive.py` briefly edits `sw.js` to simulate a release, then restores it.
