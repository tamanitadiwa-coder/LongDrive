# LongDrive tests

Automated checks for gameplay, Ghost, vehicles, input and offline behaviour.

| File | What it checks | How |
|---|---|---|
| `sim_test.mjs` | Fairness of traffic (40 × 4-min runs), difficulty, lane changes, collisions, near misses, combos, every Ghost earning/storage/activation rule, progression | Node, game code run headless, fixed 60 Hz |
| `test_longdrive.py` | Loading under `/LongDrive/`, versions, input, pause, storage, offline cache, updates | Chrome |
| `test_ghost.py` | Ghost earned through real near misses, HUD, activation, storage upgrades, persistence, save migration | Chrome |
| `test_gamepad.py` | Controller mapping, deadzone, debouncing, disconnect/reconnect, L1 Ghost | Chrome + **simulated** gamepad |
| `test_vehicles.py` | Every vehicle × paint renders, sizes, lane fit, hitbox inside the body | Chrome |
| `test_integration.py` | HUD layout on iPhone sizes, controller + touch together, Ghost in live traffic, heavy-traffic cost | Chrome |
| `test_opening.py` | TAMANY.TECH opening | Chrome |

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
