# Phase 2D plan: sound, accounts, ranking, cloud progress, offline sync

This branch (`mobile-phase-2d`) holds the groundwork. `main` stays the Android test candidate
until your phone test; nothing here merges into it before then.

Every new package below is included in **Expo Go for SDK 58**, so Android testing stays as
simple as `npx expo start`. Versions are the ones SDK 58 pins.

| Package | Why | In Expo Go |
| --- | --- | --- |
| `expo-audio` ~58.0.12 | Music and sound effects (the existing MP3 / M4A files play on Android and iPhone) | Yes |
| `expo-crypto` ~58.0.9 | Player ids in the Worker's format (`randomUUID`; Hermes has no `crypto.randomUUID`) | Yes |
| `@react-native-community/netinfo` 12.0.1 | Send queued runs and progress when the connection returns | Yes |
| `expo-secure-store` (already installed) | The sign-in token, in the Android Keystore / iOS Keychain | Yes |

## Done on this branch

- **`src/net/client.ts`**, a typed client for every Worker endpoint the browser game uses:
  health, names, claim, rename, restore, PIN change, delete, save, load, runs, Top 100, my position.
- **`tests/mobile_client_test.mjs`**: 17/17 against the real Worker code on local SQLite, called the
  way a phone calls it (no `Origin` header, with the Worker allowing only the GitHub Pages origin for
  browsers). Covered:
  - claim, wrong-PIN refusal and restore;
  - an accepted run that sets the world record, a duplicate counted once, an impossible run refused
    (422) and a wrong token refused (403);
  - Top 100 with names only, and my position;
  - a cloud save, a stale revision refused (409), load, and delete removing the driver from the ranking.

  This is **not** the deployed Worker; that check is your `check.html` or a phone.
- Facts from this work that the port must honour:
  - player ids are UUIDs;
  - `/v1/save` takes the browser's sealed bundle **as text** plus a numeric `progress`;
  - the run id must keep its `Date.now()` base-36 prefix;
  - a run's score is distance plus 50 × (combo + 1) per near miss.

## Order of work (each step tested before the next)

1. **Sound.**
   - Port the browser game's mixer rules to `expo-audio`:
     - five channels (music, engine, effects, UI, ambience);
     - per-sound voice limits and gaps;
     - the engine as two loops with speed-dependent volume and rate;
     - the soundtrack shuffle with 2.5 s crossfades and screen moods.
   - Settings get Sound and Music switches and volumes.
   - Limitation to watch: `expo-audio` has no Web Audio graph. If engine pitch or crossfades sound
     wrong on your phone, the fallback is `react-native-audio-api`, which needs a development build
     (`eas build --profile development`).
2. **Accounts (name + PIN).**
   - Screens: Reserve, "I've played before" (restore), Change PIN, Delete.
   - Same name and PIN rules as the browser: `js/core/handle-rules.js`, generated into the app like
     `config.generated.ts`, with a drift check.
   - The PIN is never stored. The token lives in SecureStore. Lockout messages use `retryAfterSec`.
3. **Ranking submission.**
   - Port `js/core/leaderboard.js`: queue of runs waiting to be sent (max 200, ≤ 29 days old), sent
     in order; 422 and 409 drop the run, 429 backs off.
   - Game-over messages as on the browser:
     - NEW WORLD RECORD
     - NEW GLOBAL TOP 100
     - NEW PERSONAL BEST · GLOBAL RANK #n · UP k
     - NO PERSONAL RECORD IMPROVEMENT
     - ranking pending when offline.
   - Never a made-up rank. The Ranking screen gains "Your position".
4. **Cloud progress.**
   - Port the rest of the browser save, so a browser player can sign in on the phone and keep
     everything, and the reverse:
     - the per-phone ledger;
     - `progressOf`;
     - `cloudBundle` (`{app, kind, format, handle, save, sum, prefs}`);
     - `mergeCloud`, with best-of-both for distances, records, cars and paints, and last-saved for
       choices.
   - Revision checks: an older copy can never overwrite newer progress.
   - **Parity tests** run the browser's `mergeCloud` and the app's on the same inputs.
5. **Offline sync.**
   - NetInfo triggers sending the run queue and the progress.
   - Uploads at most once a minute and at game over (the browser's rule).
   - Nothing local is ever erased because the server is unreachable.

Each step ends with:
- the Node and Jest suites;
- a Worker contract test, where the step uses the Worker;
- an Android bundle build;
- a note of what still needs your phone.

Accounts and cloud progress against the **deployed** Worker are tested only with your approval,
using a test name that is deleted afterwards.
