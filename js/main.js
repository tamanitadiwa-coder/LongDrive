// LongDrive — entry point. Creates each system and wires them together.
//
//   input ──► intentions ──► update (fixed 60 Hz) ──► game state
//                                    │
//   render (every display frame) ◄───┘   reads state, never changes it

import { CONFIG } from './config.js';
import { createLoop } from './core/loop.js';
import { createRenderer } from './core/renderer.js';
import { createStateMachine, STATES } from './core/state.js';
import { createInput, INTENT } from './core/input.js';
import { createStorage, requestPersistence } from './core/storage.js';
import { isDebugEnabled, createDebug } from './core/debug.js';
import { createGamepad } from './core/gamepad.js';
import { loadAssets } from './game/assets.js';
import { createGame } from './game/game.js';
import { createHud } from './ui/hud.js';

const stage = document.getElementById('stage');
const canvas = document.getElementById('view');

const renderer = createRenderer(canvas, CONFIG.render);
const state = createStateMachine(STATES.BOOT);
const input = createInput(stage, CONFIG.input);
const storage = createStorage(CONFIG.storage);
const params = new URLSearchParams(location.search);

let game = null; // created once the art is ready
let swStatus = 'pending';
let persistStatus = 'pending';
let lastResult = null;

// ---------- HUD ----------

const hud = createHud(document.getElementById('ui'), {
  onPause: () => { if (state.is(STATES.PLAYING) && game.mode === 'run') state.go(STATES.PAUSED); },
  onResume: () => { if (state.is(STATES.PAUSED)) state.go(STATES.PLAYING); },
  onRestart: () => restart(),
});
hud.setState(STATES.BOOT);

function restart() {
  if (!game) return;
  if (state.is(STATES.PAUSED)) state.go(STATES.READY);
  if (state.is(STATES.READY) || state.is(STATES.GAME_OVER)) state.go(STATES.PLAYING);
}

// ---------- Game controller (optional; touch always works) ----------

const pad = createGamepad({
  input,
  cfg: CONFIG.gamepad,
  canSteer: () => !!game && state.is(STATES.PLAYING) && game.mode === 'run',
  onConnect: () => {
    hud.setController(true);
    hud.toast('Controller connected');
  },
  onDisconnect: () => {
    hud.setController(false);
    hud.toast('Controller disconnected');
    // Losing the controller mid-run pauses, like leaving the app.
    if (game && state.is(STATES.PLAYING) && game.mode === 'run') state.go(STATES.PAUSED);
  },
});

// ---------- Actions → state transitions ----------

function handleAction(a) {
  if (!game) return;
  switch (state.current) {
    case STATES.READY:
      if (a.type === INTENT.CONFIRM) state.go(STATES.PLAYING);
      break;
    case STATES.PLAYING:
      if (a.type === INTENT.PAUSE && game.mode === 'run') state.go(STATES.PAUSED);
      break;
    case STATES.PAUSED:
      if (a.type === INTENT.PAUSE || a.type === INTENT.CONFIRM) state.go(STATES.PLAYING);
      break;
    case STATES.GAME_OVER:
      // Restart from the keyboard or controller; on touch the Restart button
      // is used, so a stray tap right after a crash can't start a new run.
      // The controller also waits a moment, in case ✕ was being mashed.
      if (a.type !== INTENT.CONFIRM) break;
      if (a.source === 'key') state.go(STATES.PLAYING);
      if (a.source === 'pad' && performance.now() - state.enteredAt >= CONFIG.gamepad.restartGuardMs) state.go(STATES.PLAYING);
      break;
  }
}

state.onChange((next, prev) => {
  hud.setState(next);
  if (next === STATES.READY && game) game.attract(7);
  if (next === STATES.PLAYING && prev !== STATES.PAUSED) {
    input.lanes.clear();
    const seed = params.has('seed') ? Number(params.get('seed')) : undefined;
    game.startRun(seed);
  }
  if (next === STATES.PAUSED || next === STATES.GAME_OVER) input.lanes.clear();
});

function onGameOver(result) {
  const prevBest = storage.data.best;
  const isNew = storage.recordRun(result.score, result);
  lastResult = { ...result, isNew };
  hud.gameOver(result, Math.max(prevBest, storage.data.best), isNew);
  state.go(STATES.GAME_OVER);
}

// ---------- Fixed-step update / per-frame render ----------

function update(dt) {
  pad.poll();
  for (const a of input.takeActions()) handleAction(a);
  if (!game) return;
  if (state.is(STATES.PLAYING) || state.is(STATES.READY) || state.is(STATES.GAME_OVER)) {
    game.update(dt, state.is(STATES.PLAYING) ? input.lanes : null);
  }
  if (debug) debug.update(dt);
}

function render(alpha) {
  if (!game) {
    renderer.clear('#000');
    return;
  }
  game.render(renderer.ctx, state.is(STATES.PAUSED) ? 1 : alpha);
  const s = game.scoring;
  hud.update(performance.now(), state.is(STATES.READY) ? 0 : s.score, storage.data.best, s.combo, game.runTime, state.is(STATES.PLAYING));
  if (debug) debug.render(alpha);
}

const loop = createLoop({ ...CONFIG.loop, update, render });

// Keep 60 fps healthy: if our own work per frame is measured as too slow,
// draw at 2× instead of 3× (still sharp; far fewer pixels).
let slowSince = 0;
setInterval(() => {
  if (!game || !state.is(STATES.PLAYING)) { slowSince = 0; return; }
  if (loop.stats.workMs > CONFIG.render.slowWorkMs && renderer.view.dpr > CONFIG.render.fallbackDpr) {
    slowSince += 1;
    if (slowSince >= 2) renderer.setMaxDpr(CONFIG.render.fallbackDpr);
  } else {
    slowSince = 0;
  }
}, 1000);

// ---------- Debug (only with ?debug=1) ----------

const debug = isDebugEnabled()
  ? createDebug({
      stage, loop, renderer, state, input, storage,
      getGame: () => game,
      pad,
      getSwStatus: () => swStatus,
      getPersist: () => persistStatus,
    })
  : null;

if (debug) {
  window.LongDrive = { CONFIG, state, input, storage, renderer, loop, debug, hud, pad, get game() { return game; }, get lastResult() { return lastResult; } };
}

// ---------- Lifecycle ----------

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
  // player gets the new files immediately. Never interrupts a run.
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
      // Ask for an update check on every launch and whenever the app comes
      // back to the foreground — browsers don't reliably do this themselves,
      // and a Home Screen app can resume for days without a fresh page load.
      // Never during the very first install: a check queued behind an
      // install in progress can stall the browser's service-worker queue.
      const check = () => {
        if (reg.installing || reg.waiting || !reg.active) return;
        reg.update().catch(() => {});
      };
      if (hadController) check();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    })
    .catch((err) => {
      swStatus = 'error';
      console.warn('[sw] registration failed', err);
    });
}

// ---------- Boot ----------

async function boot() {
  registerServiceWorker();
  requestPersistence().then((r) => {
    persistStatus = r === null ? 'unsupported' : String(r);
  });
  loop.start(); // black frames while the art loads (usually well under a second)

  try {
    if (document.fonts && document.fonts.load) {
      await Promise.all([document.fonts.load('italic 800 20px Saira'), document.fonts.load('600 12px Saira')]).catch(() => {});
    }
    const assets = await loadAssets({ version: CONFIG.version, pxPerMetre: (CONFIG.view.laneScreen * renderer.view.width / CONFIG.view.laneWidth) * renderer.view.dpr });
    game = createGame(assets);
    game.showHitboxes = !!debug && params.get('hitbox') === '1';
    game.hooks.over = onGameOver;
    game.hooks.nearMiss = (points, combo, lat) => {
      const v = game.view;
      const side = lat < game.player.lat ? -1 : 1;
      hud.popup(points, v.x(game.player.lat + side * 2.6, 0), v.Yp - v.H * 0.1);
    };
    game.resize(renderer.ctx, renderer.view.width, renderer.view.height);
    renderer.onResize((v) => game.resize(renderer.ctx, v.width, v.height));
    game.attract(7);
    state.go(STATES.READY);
    hud.ready();
  } catch (err) {
    const show = window.__LONGDRIVE_SHOW__;
    if (show) show('Could not load game art: ' + (err && err.message ? err.message : String(err)));
    else throw err;
  }
}

boot();
window.__LONGDRIVE_BOOTED__ = CONFIG.version; // tells the loader which version is running
