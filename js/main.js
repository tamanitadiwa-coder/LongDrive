// LongDrive — entry point. Creates each system and wires them together.
//
//   input ──► intentions ──► update (fixed 60 Hz) ──► game state
//                                    │
//   render (every display frame) ◄───┘   reads state, never changes it
//
// Stage 1: foundation only. The road, vehicles and gameplay plug into
// update()/render() in later stages.

import { CONFIG } from './config.js';
import { createLoop } from './core/loop.js';
import { createRenderer } from './core/renderer.js';
import { createStateMachine, STATES } from './core/state.js';
import { createInput, INTENT } from './core/input.js';
import { createStorage, requestPersistence } from './core/storage.js';
import { isDebugEnabled, createDebug } from './core/debug.js';

const stage = document.getElementById('stage');
const canvas = document.getElementById('view');

const renderer = createRenderer(canvas, CONFIG.render);
const state = createStateMachine(STATES.BOOT);
const input = createInput(stage, CONFIG.input);
const storage = createStorage(CONFIG.storage);

// Per-run data. Stage 3 replaces the placeholder timer with real gameplay.
const run = { version: CONFIG.version, time: 0, lastScore: null, lastWasBest: false };

let swStatus = 'pending';
let persistStatus = 'pending';

// ---------- Actions → state transitions ----------

function handleAction(type) {
  if (debug && debug.handleAction(type)) return;

  switch (state.current) {
    case STATES.READY:
      if (type === INTENT.CONFIRM) state.go(STATES.PLAYING);
      break;
    case STATES.PLAYING:
      if (type === INTENT.PAUSE) state.go(STATES.PAUSED);
      break;
    case STATES.PAUSED:
      if (type === INTENT.PAUSE || type === INTENT.CONFIRM) state.go(STATES.PLAYING);
      break;
    case STATES.GAME_OVER:
      if (type === INTENT.CONFIRM) state.go(STATES.PLAYING); // instant restart
      break;
  }
}

state.onChange((next, prev) => {
  // Starting a fresh run: reset run data and discard stale steering input.
  if (next === STATES.PLAYING && prev !== STATES.PAUSED) {
    run.time = 0;
    input.lanes.clear();
  }
  if (next === STATES.PAUSED || next === STATES.GAME_OVER) {
    input.lanes.clear();
  }
});

// ---------- Fixed-step update / per-frame render ----------

function update(dt) {
  for (const a of input.takeActions()) handleAction(a.type);

  if (state.is(STATES.PLAYING)) {
    run.time += dt;
    // Stage 3: game.update(dt, input.lanes)
  }

  if (debug) debug.update(dt);
}

function render(alpha) {
  renderer.clear('#000');
  // Stage 2: world.render(renderer, alpha)
  if (debug) debug.render(alpha);
}

const loop = createLoop({ ...CONFIG.loop, update, render });

// ---------- Debug (only with ?debug=1) ----------

const debug = isDebugEnabled()
  ? createDebug({
      stage,
      loop,
      renderer,
      state,
      input,
      storage,
      run,
      getSwStatus: () => swStatus,
      getPersist: () => persistStatus,
    })
  : null;

if (debug) {
  // Handy for testing from a desktop console.
  window.LongDrive = { CONFIG, state, input, storage, renderer, loop, run, debug };
}

// ---------- Lifecycle ----------

// Auto-pause when the app is hidden (home button, app switch, lock).
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.is(STATES.PLAYING)) state.go(STATES.PAUSED);
});
window.addEventListener('pagehide', () => {
  if (state.is(STATES.PLAYING)) state.go(STATES.PAUSED);
});

// ---------- Offline support (service worker) ----------

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    swStatus = 'unsupported';
    return;
  }
  const params = new URLSearchParams(location.search);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

  // During local development the cache would hide your edits, so the
  // service worker is off on localhost unless you add ?sw=1.
  if (isLocal && params.get('sw') !== '1') {
    navigator.serviceWorker.getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
    swStatus = 'off (local dev)';
    return;
  }

  // When a new release's service worker takes over, reload once so the
  // player gets the new files immediately instead of on the visit after.
  // Never interrupts a run in progress.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    if (state.is(STATES.PLAYING) || state.is(STATES.PAUSED)) return;
    reloading = true;
    location.reload();
  });

  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      swStatus = reg.active ? 'active' : 'installing';
      navigator.serviceWorker.ready.then(() => { swStatus = 'active'; });
    })
    .catch((err) => {
      swStatus = 'error';
      console.warn('[sw] registration failed', err);
    });
}

// ---------- Boot ----------

// Temporary notice for the foundation build, so the normal URL visibly
// confirms the game loaded (Stage 1 draws nothing yet). Removed when the
// real game screen arrives.
function showBuildNote() {
  const note = document.createElement('div');
  note.id = 'build-note';
  note.innerHTML =
    '<p class="wordmark">LongDrive</p>' +
    `<p>Foundation build · v${CONFIG.version}</p>` +
    '<p>No gameplay yet</p>' +
    '<a href="?debug=1">Open debug view</a>';
  document.getElementById('ui').appendChild(note);
}

function boot() {
  if (!debug) showBuildNote();
  registerServiceWorker();
  requestPersistence().then((r) => {
    persistStatus = r === null ? 'unsupported' : String(r);
  });
  state.go(STATES.READY);
  loop.start();
  window.__LONGDRIVE_BOOTED__ = CONFIG.version; // tells the loader which version is running
}

boot();
