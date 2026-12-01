# LongDrive tests

Automated checks for gameplay, Ghost, vehicles, input and offline behaviour.

| File | What it checks | How |
|---|---|---|
| `sim_test.mjs` | Fairness of traffic (40 × 4-min runs), difficulty, lane changes, collisions, strict near misses (genuine vs close vs ordinary vs collision, timing sweep, no duplicates), combos, every Ghost rule incl. the 3-4-5-6 requirement, progression | Node, game code run headless, fixed 60 Hz |
| `test_longdrive.py` | Loading under `/LongDrive/`, versions, input, pause, storage, offline cache, updates | Chrome |
| `test_ghost.py` | Ghost earned through real near misses, HUD, activation, storage upgrades, persistence, save migration | Chrome |
| `test_gamepad.py` | Universal controller mapping: ✕/A Ghost (hold, no charge, paused, game over), D-pad/stick lanes, deadzone, debouncing, menu navigation without touch, several pads (DualShock-style + Xbox), non-standard mapping (hat D-pad), disconnect/reconnect, battery-friendly polling | Chrome + **simulated** gamepads |
| `test_vehicles.py` | Every vehicle × paint renders from the 3D sheets: sizes unchanged, hitbox inside the drawn car, lane fit, tail lights, paint, memory | Chrome |
| `test_audio.py` | Sound: playback audio session, sound-check panel + test buttons (tone reaches the output), diagnostics, nothing before the first tap, unlock, engine follows speed, pass-by/near-miss limits, Ghost sounds, pause/resume/restart/crash, volume/mute/persistence, backgrounding, output level | Chrome Web Audio (not an iPhone speaker) |
| `test_soundtrack.py` | Soundtrack: nothing before the first tap, one song streamed at a time, same song continues through menu/garage/run/crash/game over/restart/settings (no restarts, sampled every 100 ms), moods, skip + crossfade, shuffle bag (all three before a repeat, never twice in a row), reopen opens with a different song, music on/off resumes in place, five separate volumes, effects off, backgrounding, offline song cache + byte ranges, default mix level | Chrome (real AAC), not an iPhone |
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
