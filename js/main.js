// LongDrive — entry point. Creates each system and wires them together.
//
//   input ──► intentions ──► update (fixed 60 Hz) ──► game state
//                                    │
//   render (every display frame) ◄───┘   reads state, never changes it

import { CONFIG, GARAGE } from './config.js';
import { createLoop } from './core/loop.js';
import { createRenderer } from './core/renderer.js';
import { createStateMachine, STATES } from './core/state.js';
import { createInput, INTENT } from './core/input.js';
import { createStorage, requestPersistence } from './core/storage.js';
import { isDebugEnabled, createDebug } from './core/debug.js';
import { createGamepad } from './core/gamepad.js';
import { createAudio } from './core/audio.js';
import { loadAssets } from './game/assets.js';
import { createGame } from './game/game.js';
import { createHud } from './ui/hud.js';
import { createGarage } from './ui/garage.js';
import { capacityFor, nextUnlock } from './game/progression.js';

const stage = document.getElementById('stage');
const canvas = document.getElementById('view');

const renderer = createRenderer(canvas, CONFIG.render);
const state = createStateMachine(STATES.BOOT);
const input = createInput(stage, CONFIG.input);
const storage = createStorage({ ...CONFIG.storage, maxGhostCapacity: CONFIG.ghost.maxCapacity, garage: GARAGE });
const params = new URLSearchParams(location.search);
const audio = createAudio({ version: CONFIG.version, music: CONFIG.music, mix: CONFIG.mix });

let game = null; // created once the art is ready
let swStatus = 'pending';
let persistStatus = 'pending';
let lastResult = null;

// ---------- HUD ----------

const hud = createHud(document.getElementById('ui'), {
  onPause: () => { if (state.is(STATES.PLAYING) && game.mode === 'run') state.go(STATES.PAUSED); },
  onResume: () => { if (state.is(STATES.PAUSED)) state.go(STATES.PLAYING); },
  onRestart: () => restart(),
  onGhost: () => tryGhost(),
  onVolume: (ch, v) => { audio.setVolume(ch, v); hud.setSound(audio.settings); },
  onMusicOn: () => { audio.setMusicOn(!audio.settings.musicOn); hud.setSound(audio.settings); refreshNowPlaying(); },
  onSfxOn: () => { audio.setSfxOn(!audio.settings.sfxOn); hud.setSound(audio.settings); },
  onSkip: () => { audio.music.skip(); refreshNowPlaying(); },
  onMute: () => { audio.toggleMute(); hud.setSound(audio.settings); },
  onUi: (kind) => audio.ui(kind || 'select'),
  onSoundPanel: (open) => {
    input.lanes.clear();
    clearInterval(diagTimer);
    if (open) {
      hud.setDiag(audio.diagnostics());
      diagTimer = setInterval(() => hud.setDiag(audio.diagnostics()), 400);
    }
  },
  onTest: (kind) => { audio.test(kind).then(() => hud.setDiag(audio.diagnostics())); },
  onPlay: () => { if (game && state.is(STATES.READY) && !splashOpen) state.go(STATES.PLAYING); },
  onGarage: () => openGarage(true),
  onMenu: () => { if (state.is(STATES.GAME_OVER)) state.go(STATES.READY); },
});
let diagTimer = 0;
hud.setSound(audio.settings);
// Soundtrack: one player for the whole session (js/core/music.js). It starts on
// the first permitted tap and is never restarted by screens, runs or crashes.
let shownSong = null;
function refreshNowPlaying() {
  const np = audio.music.now();
  hud.setNowPlaying(np);
  // a new song during a run: a brief, quiet title card (nothing else on the driving screen)
  if (np.on && np.id && np.playing && np.id !== shownSong) {
    if (shownSong !== null && state.is(STATES.PLAYING)) hud.toast('♪  ' + np.title);
    shownSong = np.id;
  }
}
setInterval(refreshNowPlaying, 500);

// ---------- Garage (Stage 2.5) ----------

const carById = (id) => GARAGE.cars.find((c) => c.id === id) || GARAGE.cars[0];
let carKey = '';

/** Puts the selected car, in its paint, into the game (only between runs). */
async function applyCar() {
  if (!game) return;
  const gsave = storage.data.garage;
  const car = carById(gsave.selected);
  const paint = GARAGE.paints[gsave.paint[car.id]] || GARAGE.paints[car.paint];
  const key = car.id + '|' + paint.hex;
  if (key === carKey) return;
  try {
    const rec = await game.assets.loadPlayer(car.sprite, paint.hex, { w: car.w, l: car.l });
    game.setPlayerCar(rec, car);
    carKey = key;
  } catch (err) {
    console.warn('[garage] could not load car', err); // keep driving the current car
  }
}

const garage = createGarage({
  root: document.getElementById('ui'),
  storage,
  cars: GARAGE.cars,
  paints: GARAGE.paints,
  version: CONFIG.version,
  handlers: {
    onClose: () => openGarage(false),
    onDrive: () => { openGarage(false); if (state.is(STATES.READY)) state.go(STATES.PLAYING); },
    onCarChange: () => applyCar(),
    onUi: () => audio.ui('tap'),
  },
});

function openGarage(on) {
  if (on && (!game || !state.is(STATES.READY))) return;
  garage.show(on);
  hud.setGarage(on);
  input.lanes.clear();
}

// ---------- GHOST + progression ----------

const PH = CONFIG.ghost;
const fmtN = (n) => Math.floor(n).toLocaleString('en-US');

function tryGhost() {
  // Only during an active run: never while paused, crashed or on a menu.
  if (game && state.is(STATES.PLAYING) && game.mode === 'run') game.activateGhost();
}

/** Unlocked capacity from the save (never lower than the career milestones). */
function syncCapacity() {
  const fromCareer = capacityFor(storage.data.career.score, PH.unlocks, PH.maxCapacity);
  storage.raiseGhostCapacity(fromCareer, PH.maxCapacity);
  const cap = Math.min(PH.maxCapacity, storage.data.career.ghostCapacity);
  if (game) game.setGhostCapacity(cap);
  return cap;
}

function careerLine(cap) {
  const next = nextUnlock(cap, PH.unlocks, PH.maxCapacity);
  const total = storage.data.career.score;
  return next
    ? `CAREER ${fmtN(total)} · GHOST STORAGE ${next.charges} AT ${fmtN(next.careerScore)}`
    : `CAREER ${fmtN(total)} · GHOST STORAGE ${cap} · MAX`;
}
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
    hud.toast('Controller connected · ✕ / A = Ghost');
  },
  onDisconnect: () => {
    hud.setController(false);
    hud.toast('Controller disconnected');
    // Losing the controller mid-run pauses, like leaving the app.
    if (game && state.is(STATES.PLAYING) && game.mode === 'run') state.go(STATES.PAUSED);
  },
});

// ---------- Opening splash ----------
// The TAMANY.TECH opening plays once per application launch — i.e. once
// per page load: a new tab, a reopened browser or a cold start of the
// Home Screen app. It deliberately never reads or writes localStorage,
// sessionStorage or IndexedDB, so saved progress can never skip it and
// it can never touch saved progress. Inside a running session nothing
// replays it: menus, restarts and pauses are in-page state changes, and
// returning from the background resumes the same page (the splash
// element is removed from the page once it has finished).
//
// It ends when BOTH the sequence has played (SPLASH_MIN_MS) and the game
// is ready. If loading takes longer, the title stays with its loading line
// until it is. Once the brand has been on screen a tap can skip the rest.

const splash = document.getElementById('splash');
let splashOpen = !!splash;
let assetsReady = false;
let splashSkip = false;
const QUICK = document.documentElement.classList.contains('splash-quick'); // test flag only
const SPLASH_MIN_MS = QUICK ? 0 : 3500;
const SPLASH_SKIP_AFTER_MS = QUICK ? 0 : 1700; // POWERED BY TAMANY.TECH has been shown
const splashT0 = performance.now();
let splashTimer = 0;

function endSplash() {
  if (!splashOpen) return;
  clearTimeout(splashTimer);
  if (!assetsReady) return; // boot() calls again when ready
  const wait = splashSkip ? 0 : SPLASH_MIN_MS - (performance.now() - splashT0);
  if (wait > 0) {
    splashTimer = setTimeout(endSplash, wait);
    return;
  }
  splashOpen = false;
  splash.classList.add('done'); // loading line fills…
  setTimeout(() => {
    splash.classList.add('out'); // …then the opening fades into the menu
    setTimeout(() => splash.remove(), 500);
  }, QUICK ? 0 : 320);
}
if (splash) {
  splash.addEventListener('pointerdown', () => {
    if (performance.now() - splashT0 < SPLASH_SKIP_AFTER_MS) return;
    splashSkip = true;
    endSplash();
  });
}

// ---------- Actions → state transitions ----------

const NAV = { [INTENT.NAV_UP]: 'up', [INTENT.NAV_DOWN]: 'down', [INTENT.NAV_LEFT]: 'left', [INTENT.NAV_RIGHT]: 'right' };

function handleAction(a) {
  if (!game || splashOpen) return; // nothing starts behind the opening
  if (garage.open) {
    // Garage: ←/→ browse (unless a control is highlighted), ↑/↓ highlight,
    // ✕/A/Enter press the highlight or Select/Drive, ○/B/Esc back to the menu.
    const dir = NAV[a.type];
    if (dir) {
      if ((dir === 'left' || dir === 'right') && !hud.padFocused()) garage.browse(dir === 'left' ? -1 : 1);
      else hud.padNav(dir);
      return;
    }
    if (a.type === INTENT.CONFIRM) { if (!(a.source === 'pad' && hud.padActivate())) garage.action(); return; }
    if (a.type === INTENT.BACK || a.type === INTENT.PAUSE) openGarage(false);
    return;
  }
  // Controller on menus: move / press the highlight, ○/B goes back.
  if (NAV[a.type]) { hud.padNav(NAV[a.type]); return; }
  if (hud.soundOpen) {
    // Sound panel: only the controller acts here (touch uses the panel itself).
    if (a.source !== 'pad') return;
    if (a.type === INTENT.CONFIRM && hud.padActivate()) return;
    if (a.type === INTENT.BACK || a.type === INTENT.PAUSE || a.type === INTENT.CONFIRM) hud.openSound(false);
    return;
  }
  if (a.type === INTENT.BACK) {
    if (state.is(STATES.PAUSED)) state.go(STATES.PLAYING); // ○/B on the pause screen = resume
    return;
  }
  if (a.type === INTENT.CONFIRM && a.source === 'pad' && !state.is(STATES.PLAYING) && hud.padActivate()) return;
  if (a.type === INTENT.GHOST) {
    tryGhost();
    return;
  }
  switch (state.current) {
    case STATES.READY:
      if (a.type === INTENT.CONFIRM) state.go(STATES.PLAYING);
      break;
    case STATES.PLAYING:
      if (a.type === INTENT.PAUSE && game.mode === 'run') state.go(STATES.PAUSED);
      break;
    case STATES.PAUSED:
      // A tap in the same instant as pausing (e.g. OPTIONS + a finger on the
      // screen) must not resume straight away.
      if (a.type === INTENT.CONFIRM && (a.source === 'tap' || a.source === 'click') && performance.now() - state.enteredAt < 300) break;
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
  // Sound follows the game state: pause fades it out, a new run restarts
  // the engine, leaving a run without a crash stops every game sound.
  if (next === STATES.PLAYING && prev === STATES.PAUSED) audio.resume();
  else if (next === STATES.PLAYING) { audio.ui('start'); audio.runStart(); }
  if (next === STATES.PAUSED) audio.pause();
  if (next === STATES.READY && prev === STATES.PAUSED) audio.stopRun();
  if (next === STATES.GAME_OVER) audio.gameOver({ newBest: !!(lastResult && lastResult.isNew && !lastResult.duplicate), newCar: !!(lastResult && lastResult.newCars && lastResult.newCars.length) });
  if (next === STATES.READY && prev === STATES.GAME_OVER) audio.menuMood();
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
  const prevCap = storage.data.career.ghostCapacity;
  const rec = storage.recordRun(result.score, result); // once per run id (adds this run's distance)
  const cap = syncCapacity();
  const unlocked = !rec.duplicate && cap > prevCap;
  const newCars = storage.unlockByDistance().map((id) => carById(id).name);
  lastResult = { ...result, isNew: rec.isBest, duplicate: rec.duplicate, capacity: cap, unlocked, newCars };
  hud.gameOver(result, Math.max(prevBest, storage.data.best), rec.isBest, { unlocked, capacity: cap, line: careerLine(cap), newCars });
  hud.setCareer(careerLine(cap));
  state.go(STATES.GAME_OVER);
}

// ---------- Fixed-step update / per-frame render ----------

function update(dt) {
  pad.poll();
  for (const a of input.takeActions()) handleAction(a);
  if (garage.open) {
    // keyboard ←/→ arrive as lane changes: browse the garage with them
    for (let l = input.lanes.take(); l; l = input.lanes.take()) garage.browse(l.dir === 'left' ? -1 : 1);
  }
  if (!game) return;
  if (state.is(STATES.PLAYING) || state.is(STATES.READY) || state.is(STATES.GAME_OVER)) {
    game.update(dt, state.is(STATES.PLAYING) ? input.lanes : null);
  }
  if (state.is(STATES.PLAYING) && game.mode === 'run') audio.engine(game.speed, game.ghost.active);
  if (debug) debug.update(dt);
}

function render(alpha) {
  if (!game) {
    renderer.clear('#000');
    return;
  }
  if (garage.open) return; // the Garage covers the screen: don't draw the road behind it
  game.render(renderer.ctx, state.is(STATES.PAUSED) ? 1 : alpha);
  const ph = game.ghost;
  hud.setGhost(ph.charges, ph.capacity, ph.energy, ph.active, ph.active ? Math.max(0, ph.left) / PH.durationSec : 0, ph.relock > 0, ph.need);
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
  window.LongDrive = { CONFIG, GARAGE, state, input, storage, renderer, loop, debug, hud, pad, audio, garage, applyCar, get game() { return game; }, get lastResult() { return lastResult; } };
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

  // When a new release's service worker takes over mid-session, the page
  // is NOT reloaded: a reload would be a second launch (and replay the
  // opening). The running copy keeps working; the next launch opens the
  // new release, which the service worker has already cached.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) swStatus = 'updated (next launch)';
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
    game.hooks.ghost = (what) => {
      const v = game.view;
      const x = v.x(game.player.lat, 0);
      const y = v.Yp - v.H * 0.13;
      if (what === 'start') hud.popup(0, x, y, 'GHOST');
      else if (what === 'charge') hud.popup(0, x, y, '+1 GHOST');
      else if (what === 'full') hud.popup(0, x, y, 'GHOST FULL');
      if (what === 'energy' || what === 'charge' || what === 'full') hud.ghostEvent(what);
      audio.ghost(what, game.ghost.energy);
    };
    game.hooks.crash = () => audio.crash();
    game.hooks.pass = (dLat, rel) => audio.pass(dLat, rel);
    game.hooks.steer = (dir, moved) => audio.steer(dir, moved);

    hud.setCareer(careerLine(syncCapacity()));
    game.hooks.nearMiss = (points, combo, lat) => {
      const v = game.view;
      const side = lat < game.player.lat ? -1 : 1;
      hud.popup(points, v.x(game.player.lat, 0), v.Yp - v.H * 0.21, `NEAR MISS +${points}`, 'lime');
      audio.nearMiss(combo, side);
    };
    game.resize(renderer.ctx, renderer.view.width, renderer.view.height);
    renderer.onResize((v) => game.resize(renderer.ctx, v.width, v.height));
    game.attract(7);
    storage.unlockByDistance(); // e.g. migrated distance already past a threshold
    await applyCar();           // the selected car + paint from the garage
    state.go(STATES.READY);
    hud.ready();
    if (storage.loadError) hud.toast('Saved progress could not be read — a copy was kept');
    assetsReady = true;
    endSplash();
  } catch (err) {
    const show = window.__LONGDRIVE_SHOW__;
    if (splash) splash.remove(); // never hide an error behind the opening
    if (show) show('Could not load game art: ' + (err && err.message ? err.message : String(err)));
    else throw err;
  }
}

boot();
window.__LONGDRIVE_BOOTED__ = CONFIG.version; // tells the loader which version is running
