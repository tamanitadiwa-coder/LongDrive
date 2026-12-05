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
import { createIdentity } from './core/identity.js';
import { createCloud } from './core/cloud.js';
import { createLeaderboard } from './core/leaderboard.js';
import { createWelcome } from './ui/welcome.js';
import { homeScreenSteps, createInstallHelp } from './ui/install.js';
import { createHaptics } from './core/haptics.js';
import { createTouchFx } from './ui/touch-fx.js';
import { capacityFor, nextUnlock } from './game/progression.js';

const stage = document.getElementById('stage');
const canvas = document.getElementById('view');

const renderer = createRenderer(canvas, CONFIG.render);
const state = createStateMachine(STATES.BOOT);
const input = createInput(stage, CONFIG.input);
const storage = createStorage({ ...CONFIG.storage, maxGhostCapacity: CONFIG.ghost.maxCapacity, garage: GARAGE });
const params = new URLSearchParams(location.search);
const audio = createAudio({ version: CONFIG.version, music: CONFIG.music, mix: CONFIG.mix });
// Online name registry address. Tests may point it at a local registry (localhost only).
const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
// Local development never talks to the production registry (no test drivers
// in the real database): there the address comes only from the test flag.
const ONLINE = { ...CONFIG.online, handleApi: isLocalHost ? (window.__LONGDRIVE_HANDLE_API__ || '') : CONFIG.online.handleApi };
const identity = createIdentity({ storage, cfg: ONLINE });
// Progress kept online with a reserved name (iPhone Safari can delete website
// data after ~7 days away; this is what brings it back). Off until the
// registry is deployed (CONFIG.online.handleApi).
const cloud = createCloud({ storage, identity, cfg: ONLINE });
// World ranking: finished runs are queued on the phone and sent when possible.
const board = createLeaderboard({ storage, identity, cfg: ONLINE });
// keep the Settings line and the game-over line honest about where progress is
cloud.onChange(() => {
  if (typeof refreshPlayer === 'function') refreshPlayer();
  if (state.is(STATES.GAME_OVER)) hud.setSaveLine(saveLineState());
});
// Vibration: controller rumble / Android phone vibration where the browser has it (never on iPhone Safari).
const haptics = createHaptics({
  getPad: () => {
    try { return pad && pad.info.connected && pad.info.index >= 0 ? navigator.getGamepads()[pad.info.index] : null; } catch (_) { return null; }
  },
  isEnabled: () => storage.data.settings.haptics !== false,
});

// ---------- Steering touch feedback ----------
// The swipe surface is LongDrive's steering control. Feedback fires inside
// the touch event itself (input.hooks): a short pulse when a finger lands,
// one per lane change, nothing while a finger just rests. Phones that can
// vibrate (Android) vibrate; on iPhone, Safari's switch tick is tried and
// the on-screen ring / streak always answers (touch-fx.js).
const touchFx = createTouchFx(document.getElementById('stage'));
const steering = () => state.is(STATES.PLAYING) && game && game.mode === 'run';
const showTouchFx = () => !haptics.support().phone || storage.data.settings.haptics === false;
input.hooks.down = (x, y) => {
  if (!steering()) return;
  haptics.touch('engage');
  if (showTouchFx()) touchFx.down(x, y);
};
input.hooks.swipe = (dir, x, y) => {
  if (!steering()) return;
  haptics.touch('lane');
  if (showTouchFx()) touchFx.swipe(dir, x, y);
};
input.hooks.up = () => { if (showTouchFx()) touchFx.up(); };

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
  onHaptics: () => {
    storage.setSetting('haptics', storage.data.settings.haptics === false);
    hud.setHaptics(storage.data.settings.haptics, haptics.support());
    if (storage.data.settings.haptics) haptics.fire('near'); // a short sample, where supported
  },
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
  onPlay: () => { if (game && state.is(STATES.READY) && !splashOpen && !identity.needsHandle) state.go(STATES.PLAYING); },
  onGarage: () => { if (!identity.needsHandle) openGarage(true); },
  onMenu: () => { if (state.is(STATES.GAME_OVER)) state.go(STATES.READY); },
  onMenuPause: () => askLeave(),
  onInstall: () => { if (state.is(STATES.READY) || state.is(STATES.PAUSED)) install.open(); },
  getRecords: () => recordRows(),
  onBoard: (on) => openBoard(on),
  onBoardRefresh: () => loadBoard(true),
  onBoardFind: () => { if (!hud.showMyRow()) { const a = document.getElementById('lb-around'); if (a && !a.hidden) a.scrollIntoView({ block: 'center', behavior: 'smooth' }); } },
  onChangeName: () => { hud.openSound(false); reopenSettings = true; welcome.open('change'); },
  onIdentity: (m) => { hud.openSound(false); reopenSettings = true; welcome.open(m); },
  onExport: () => exportProgress(),
  onRestoreFile: (f) => restoreProgress(f),
});

// ---------- Player name (first launch, Settings → Change name) ----------
let reopenSettings = false;
const welcome = createWelcome(document.getElementById('ui'), {
  identity,
  onUi: (k) => audio.ui(k),
  onDone: (done, mode) => {
    refreshPlayer();
    if (done && mode === 'restore') {
      // signed back in: start fresh with the combined progress
      hud.toast(`Welcome back · ${identity.player.handle}`);
      cloud.now().finally(() => setTimeout(() => location.reload(), 700));
      return;
    }
    if (done && mode === 'pin') { hud.toast('PIN changed'); }
    else if (done && mode === 'delete') { hud.toast('Online account deleted · progress kept on this phone'); }
    else if (done) hud.toast(identity.player.status === 'verified' ? `Driver · ${identity.player.handle}` : `Driver · ${identity.player.handle} · saved on this device`);
    if (done && identity.player.status === 'verified') { cloud.now(); board.flush(); }
    if (!done && mode === 'reserve') markReserveAsked();
    // kept on this phone because the registry couldn't be reached: don't ask
    // again straight away — syncName() asks once the connection is back
    if (done && identity.player.status === 'pending') markReserveAsked();
    if (reopenSettings) { reopenSettings = false; hud.openSound(true); }
    showMenuIfReady();
  },
});
/** Settings → player line: where this phone's progress is right now. */
function playerStatusText() {
  const p = identity.player;
  if (!(identity.online && p.status === 'verified' && p.token)) return identity.describe();
  const s = cloud.status;
  if (s.state === 'syncing') return 'Reserved for you · saving online…';
  if (s.state === 'offline' || s.state === 'error') return 'Reserved for you · saved on this phone — goes online when you’re connected';
  if (s.state === 'synced' && !cloud.pending) {
    const t = new Date(s.lastSync);
    return `Reserved for you · saved online ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  if (cloud.pending) return 'Reserved for you · latest progress goes online shortly';
  return identity.describe();
}
/** Game over line: saved here first, then confirmed online (signed-in players). */
function saveLineState() {
  const st = storage.status.state;
  if (st === 'failed' || st === 'saving') return st;
  if (!cloud.signedIn) return st === 'saved' && Date.now() - storage.status.lastSaved > 5000 ? '' : st;
  const c = cloud.status.state;
  if (c === 'syncing' || (cloud.pending && c !== 'offline' && c !== 'error')) return 'uploading';
  if (c === 'synced' && !cloud.pending) return 'online';
  if (c === 'offline' || c === 'error') return 'phone';
  return 'saved';
}
function refreshPlayer() {
  hud.setPlayer(identity.player.handle, playerStatusText());
  hud.setBoardButton(identity.online);
  const p = identity.player, on = identity.online;
  hud.setSaveOnline(on && p.status === 'verified' && !!p.token);
  hud.setPlayerActions({
    reserve: on && !!p.handle && p.status !== 'verified',
    pin: on && p.status === 'verified' && !!p.token,
    signin: on && (p.status !== 'verified' || !p.token),
    del: on && p.status === 'verified' && !!p.token,
  });
}
// A name kept only on this phone (chosen before online names existed, or
// offline): offer to reserve it with a PIN — at most once a day if "Later".
const RESERVE_KEY = 'longdrive.reserveAsked';
function markReserveAsked() { try { localStorage.setItem(RESERVE_KEY, String(Date.now())); } catch (_) {} }
function shouldAskReserve() {
  const p = identity.player;
  if (!identity.online || !p.handle || p.status === 'verified' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return false;
  let t = 0;
  try { t = Number(localStorage.getItem(RESERVE_KEY)) || 0; } catch (_) {}
  return Date.now() - t > 20 * 3600 * 1000;
}
refreshPlayer();
/** The menu stays covered until the player has a name. */
let unreadableNotice = false;
function showMenuIfReady() {
  if (!game || splashOpen || !state.is(STATES.READY)) return;
  if (unreadableNotice && !hud.confirmOpen) {
    // Saved progress existed but no copy could be read: say so clearly, once.
    unreadableNotice = false;
    hud.ask({
      title: 'Saved progress couldn’t be read',
      text: 'A copy has been kept on this device and nothing was overwritten. If you exported your progress before, restore that file now.',
      yes: 'Restore a file', no: 'Continue',
    }, (yes) => {
      if (yes) document.getElementById('pg-file').click();
      setTimeout(showMenuIfReady, 0);
    });
    return;
  }
  // automated tests of OTHER features skip the name screen (localhost only)
  if (identity.needsHandle && isLocalHost && window.__LONGDRIVE_TEST_PLAYER__) { identity.keepPending(window.__LONGDRIVE_TEST_PLAYER__); refreshPlayer(); return; }
  if (identity.needsHandle && !welcome.isOpen) { welcome.open('first'); return; }
  if (!welcome.isOpen && !hud.confirmOpen && shouldAskReserve()) { markReserveAsked(); welcome.open('reserve'); }
}
// A name chosen offline is registered as soon as the game is online again.
let reserveAskedThisSession = false, reserveDue = false;
/** Never during a run: the question waits for the menu. */
function askReserveIfDue() {
  if (!reserveDue || !state.is(STATES.READY) || welcome.isOpen || hud.confirmOpen || splashOpen) return;
  reserveDue = false; reserveAskedThisSession = true; markReserveAsked();
  welcome.open('reserve');
}
async function syncName() {
  const r = await identity.syncPending();
  // connection back and the name is still free: ask for the PIN once this session
  if (r === 'pin' && !reserveAskedThisSession) { reserveDue = true; askReserveIfDue(); }
  if (r === 'taken') {
    refreshPlayer();
    hud.toast('Someone reserved your name first — please pick another');
    if (state.is(STATES.READY) && !welcome.isOpen) { reopenSettings = false; welcome.open('change'); }
  }
}
window.addEventListener('online', syncName);

// ---------- Add to Home Screen help ----------
// Settings shows the "YOUR PROGRESS IS SAVED" card with this browser's steps.
// On iPhone the card already lists the steps, so the extra button (which
// opens the same steps as a sheet) is only shown where it adds something,
// e.g. Android's real Install prompt.
function refreshHomeHelp() {
  const p = install.platform;
  hud.setHomeSteps(p === 'installed' ? null : homeScreenSteps(p));
  hud.setInstallButton(install.worthShowing && p !== 'ios-safari' && p !== 'ios-other');
}
const install = createInstallHelp(document.getElementById('ui'), {
  getOfflineReady: () => (swStatus === 'active' && !!(navigator.serviceWorker && navigator.serviceWorker.controller)) ? true
    : swStatus === 'installing' || swStatus === 'pending' ? false : null,
  onClose: () => hud.padClear(),
});
refreshHomeHelp();
window.addEventListener('beforeinstallprompt', () => setTimeout(refreshHomeHelp, 0));
window.addEventListener('appinstalled', () => setTimeout(refreshHomeHelp, 0));

// ---------- Records (real numbers from this device's save) ----------
function recordRows() {
  const d = storage.data;
  const km = (m) => `${(m / 1000).toFixed(m >= 100000 ? 0 : 1)} km`;
  return [
    ['Personal best', d.best ? fmtN(d.best) : '—'],
    ['Longest run', d.records.bestDistance ? km(d.records.bestDistance) : '—'],
    ['Career distance', km(d.career.distance)],
    ['Finished runs', fmtN(d.stats.runs)],
    ['Best combo', d.stats.bestCombo ? `×${d.stats.bestCombo}` : '—'],
    ['Near misses in one run', d.records.bestNearMisses ? fmtN(d.records.bestNearMisses) : '—'],
    ['Near misses, all time', fmtN(d.stats.nearMisses)],
    ['Ghost storage', `${d.career.ghostCapacity} / ${PH.maxCapacity}`],
  ];
}

// ---------- Pause → Back to Menu ----------
/** Distance driven in a run that is left (not crashed) still counts towards the garage. */
function creditLeftRun() {
  if (!game || game.mode !== 'run' || !game.runStamp) return;
  const credited = storage.recordAbandoned({ runId: game.runStamp, distance: Math.max(0, Math.floor(game.dist - game.runStartDist)) });
  if (credited) {
    const fresh = storage.unlockByDistance().map((id) => carById(id).name);
    if (fresh.length) hud.toast(`New car unlocked · ${fresh.join(' · ')}`);
  }
}
function askLeave() {
  if (!state.is(STATES.PAUSED)) return;
  hud.ask({ title: 'Leave this run?', text: 'Distance driven still counts towards your garage. The score won’t be recorded.', yes: 'Leave', no: 'Stay' }, (yes) => {
    if (!yes || !state.is(STATES.PAUSED)) return;
    creditLeftRun();
    state.go(STATES.READY);
    hud.setCareer(careerLine(syncCapacity()));
  });
}

// ---------- Progress export / restore ----------
function exportProgress() {
  const bundle = storage.exportBundle();
  const name = `LongDrive-progress-${(bundle.handle || 'driver').replace(/[^A-Za-z0-9._-]/g, '')}-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify(bundle, null, 1)], { type: 'application/json' });
  let file = null;
  try { file = new File([blob], name, { type: 'application/json' }); } catch (_) {}
  // iPhone / Android: the share sheet offers "Save to Files"; elsewhere a normal download.
  if (file && navigator.canShare && navigator.canShare({ files: [file] }) && /iP(hone|od|ad)|Android/.test(navigator.userAgent)) {
    navigator.share({ files: [file], title: 'LongDrive progress' }).then(() => hud.toast('Progress file ready'), () => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  hud.toast('Progress file saved');
}
function restoreProgress(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let peek = null;
    try { peek = JSON.parse(String(reader.result)); } catch (_) {}
    if (!peek || peek.app !== 'LongDrive') { hud.toast('That file isn’t LongDrive progress'); return; }
    hud.ask({
      title: 'Restore this progress?',
      text: `${peek.handle ? peek.handle + ' · ' : ''}saved ${String(peek.exportedAt || '').slice(0, 10)}. It replaces the progress on this device (a copy of the current progress is kept).`,
      yes: 'Restore', no: 'Cancel',
    }, (yes) => {
      if (!yes) return;
      const r = storage.importBundle(String(reader.result));
      hud.toast(r.message);
      if (r.ok) setTimeout(() => location.reload(), 900); // start fresh with the restored progress
    });
  };
  reader.onerror = () => hud.toast('That file couldn’t be read');
  reader.readAsText(file);
}

// ---------- Save feedback (no permanent indicator) ----------
let lastFailToast = 0;
storage.onStatus((st) => {
  if (state.is(STATES.GAME_OVER)) hud.setSaveLine(saveLineState());
  if (st === 'failed' && performance.now() - lastFailToast > 30000) {
    lastFailToast = performance.now();
    hud.toast('Unable to save progress on this device');
  }
});
let diagTimer = 0;
hud.setSound(audio.settings);
hud.setHaptics(storage.data.settings.haptics !== false, haptics.support());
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
  if (state.is(STATES.PAUSED)) { creditLeftRun(); state.go(STATES.READY); }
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
    hud.setHaptics(storage.data.settings.haptics !== false, haptics.support());
  },
  onDisconnect: () => {
    hud.setController(false);
    hud.toast('Controller disconnected');
    haptics.stop();
    hud.setHaptics(storage.data.settings.haptics !== false, haptics.support());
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
  setTimeout(showMenuIfReady, QUICK ? 0 : 800); // first launch: the name screen follows the opening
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
  // Keyboard: Enter/Space on a focused button (Tab) or the highlight presses it.
  if (a.type === INTENT.CONFIRM && a.source === 'key') {
    if (hud.padFocused()) { hud.padActivate(); return; }
    const f = document.activeElement;
    if (f && f.tagName === 'BUTTON' && hud.padFocusables().includes(f)) { f.click(); return; } // only buttons of the screen on top
  }
  // Overlays first: yes/no dialog, Save LongDrive, driver name.
  if (hud.confirmOpen || install.isOpen || welcome.isOpen) {
    if (NAV[a.type]) { hud.padNav(NAV[a.type]); return; }
    if (a.type === INTENT.CONFIRM && (a.source === 'pad' || a.source === 'key')) { hud.padActivate(); return; }
    if (a.type === INTENT.BACK || a.type === INTENT.PAUSE) {
      if (hud.confirmOpen) hud.confirmBack();
      else if (install.isOpen) install.close();
      else welcome.back();
    }
    return;
  }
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
  if (hud.boardOpen) {
    if (a.type === INTENT.CONFIRM && (a.source === 'pad' || a.source === 'key') && hud.padActivate()) return;
    if (a.type === INTENT.BACK || a.type === INTENT.PAUSE || (a.type === INTENT.CONFIRM && a.source !== 'tap')) openBoard(false);
    return;
  }
  if (hud.recordsOpen) {
    // Records: ○/B, Esc or ✕ on nothing highlighted go back.
    if (a.type === INTENT.CONFIRM && (a.source === 'pad' || a.source === 'key') && hud.padActivate()) return;
    if (a.type === INTENT.BACK || a.type === INTENT.PAUSE || (a.type === INTENT.CONFIRM && a.source !== 'tap')) hud.openRecords(false);
    return;
  }
  if (hud.soundOpen) {
    // Settings: controller and keyboard act here (touch uses the panel itself).
    if (a.source !== 'pad' && a.source !== 'key') return;
    if (a.type === INTENT.CONFIRM && hud.padActivate()) return;
    if (a.type === INTENT.BACK || a.type === INTENT.PAUSE || (a.type === INTENT.CONFIRM && a.source === 'pad')) hud.openSound(false);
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
      if (a.type === INTENT.CONFIRM && !identity.needsHandle) state.go(STATES.PLAYING);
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
  if (next !== STATES.PLAYING) touchFx.clear();
  if (next === STATES.READY) setTimeout(askReserveIfDue, 400);
  // Sound follows the game state: pause fades it out, a new run restarts
  // the engine, leaving a run without a crash stops every game sound.
  if (next === STATES.PLAYING && prev === STATES.PAUSED) audio.resume();
  else if (next === STATES.PLAYING) { audio.ui('start'); audio.runStart(); }
  if (next === STATES.PAUSED) { audio.pause(); haptics.stop(); }
  if (next === STATES.READY) haptics.stop();
  if (next === STATES.READY && prev === STATES.PAUSED) audio.stopRun();
  if (next === STATES.GAME_OVER) hud.setSaveLine(saveLineState());
  if (next === STATES.READY) { refreshPlayer(); refreshHomeHelp(); setTimeout(showMenuIfReady, 0); }
  if (next === STATES.GAME_OVER) audio.gameOver({ newBest: !!(lastResult && lastResult.isNew && !lastResult.duplicate), newCar: !!(lastResult && lastResult.newCars && lastResult.newCars.length), newPaint: !!(lastResult && lastResult.newPaints && lastResult.newPaints.length) });
  if (next === STATES.READY && prev === STATES.GAME_OVER) audio.menuMood();
  if (next === STATES.READY && game) game.attract(7);
  if (next === STATES.PLAYING && prev !== STATES.PAUSED) {
    input.lanes.clear();
    const seed = params.has('seed') ? Number(params.get('seed')) : undefined;
    game.startRun(seed);
  }
  if (next === STATES.PAUSED || next === STATES.GAME_OVER) input.lanes.clear();
});

// ---------- World ranking ----------
const km = (m) => (m / 1000).toFixed(2) + ' KM';
/** Game over: this run's distance against the personal best, then the server's answer — never an invented rank. */
function showOverRank(result, prevBestDist, res) {
  const d = result.distance || 0;
  const newBest = d > prevBestDist;
  const dist = `DISTANCE <b>${km(d)}</b> · ` + (newBest
    ? `<em>NEW PERSONAL BEST</em>${prevBestDist > 0 ? ` · WAS ${km(prevBestDist)}` : ''}`
    : `PERSONAL BEST ${km(prevBestDist)}`);
  let global = '', tone = 'muted';
  if (!res || res.state === 'off') global = '';
  else if (res.state === 'sending') global = 'WORLD RANKING…';
  else if (res.state === 'local') global = 'RESERVE YOUR NAME TO JOIN THE WORLD RANKING';
  else if (res.state === 'pending') global = 'RESULT SAVED ON THIS PHONE · WORLD RANKING PENDING';
  else if (res.state === 'rejected') global = 'NOT RANKED' + (res.body && res.body.message ? ' · ' + res.body.message.toUpperCase() : '');
  else if (res.body && res.body.after) {
    const b = res.body, rank = b.after.rank;
    const up = b.before && b.before.rank > rank ? ` · UP ${b.before.rank - rank}` : '';
    if (b.worldRecord) { global = `NEW WORLD RECORD · GLOBAL RANK #${rank}`; tone = 'record'; }
    else if (b.top100) { global = `NEW GLOBAL TOP 100 · GLOBAL RANK #${rank}${up}`; tone = 'good'; }
    else if (b.improvedDistance) { global = `NEW PERSONAL BEST · GLOBAL RANK #${rank}${up}`; tone = 'good'; }
    else { global = `GLOBAL RANK #${rank} · NO PERSONAL RECORD IMPROVEMENT`; tone = ''; }
  }
  hud.setOverRank({ dist, global, tone });
}
// a queued run that reaches the server later (back online) updates the game-over line if it is still showing
board.onChange((ev) => {
  if (ev.type !== 'result') return;
  if (state.is(STATES.GAME_OVER) && lastResult && lastResult.runId === ev.runId) {
    showOverRank(lastResult, lastResult.prevBestDist ?? 0, ev.result);
  } else if (state.is(STATES.READY) && ev.result && ev.result.state === 'ranked' && ev.result.body.after && !ev.queued) {
    hud.toast(`World ranking · #${ev.result.body.after.rank}`);
  }
  if (hud.boardOpen) loadBoard(false);
});
let boardLoading = false;
async function loadBoard(force) {
  if (boardLoading) return;
  boardLoading = true;
  const carName = (id) => (GARAGE.cars.find((c) => c.id === id) || { name: id || '—' }).name;
  const p = identity.player;
  const signed = board.signedIn;
  const base = { carName, meName: signed ? p.handle : '' };
  if (force || !document.querySelector('#lb-list li')) hud.renderBoard({ ...base, state: 'loading', message: 'Loading the world ranking…' });
  try {
    if (force) await board.flush();
    const top = await board.top(force);
    let mine = null;
    if (signed && !top.offline) { try { mine = await board.mine(); } catch (_) { mine = null; } }
    const m = { ...base, rows: top.rows, total: top.total, state: 'ok', message: '' };
    if (top.offline) {
      m.state = 'offline';
      m.message = `Offline · ranking as of ${new Date(top.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    } else if (!top.rows.length) {
      m.state = 'empty'; m.message = 'No ranked runs yet — finish a run to set the first record.';
    }
    if (!identity.online) m.meText = '';
    else if (!signed) m.meText = 'Reserve your name to appear in the ranking';
    else if (mine && mine.me) {
      m.meText = `<b>#${mine.me.rank}</b>You · ${km(mine.me.distance)}`;
      m.canFind = true;
      if (mine.me.rank > 100) m.around = mine.around;
    } else if (top.offline) m.meText = board.queued ? 'Your latest results are waiting to be sent' : '';
    else m.meText = board.queued ? 'Your result is waiting to be sent' : 'Not ranked yet — finish a run';
    hud.renderBoard(m);
  } catch (e) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    hud.renderBoard({ ...base, state: offline ? 'offline' : 'error', message: offline ? 'You’re offline — the world ranking needs a connection.' : 'Couldn’t load the ranking — try Refresh.', rows: [] });
  } finally { boardLoading = false; }
}
function openBoard(on) {
  hud.openBoard(on);
  if (on) loadBoard(false);
}

function onGameOver(result) {
  const prevBest = storage.data.best;
  const prevBestDist = storage.data.records.bestDistance;
  const prevCap = storage.data.career.ghostCapacity;
  const rec = storage.recordRun(result.score, result); // once per run id (adds this run's distance)
  const cap = syncCapacity();
  const unlocked = !rec.duplicate && cap > prevCap;
  const newCars = storage.unlockByDistance().map((id) => carById(id).name);
  const newPaints = storage.lastNewPaints.map((id) => GARAGE.paints[id].name);
  lastResult = { ...result, prevBestDist, isNew: rec.isBest, duplicate: rec.duplicate, capacity: cap, unlocked, newCars, newPaints };
  cloud.schedule(true); // keep the online copy current after every run
  showOverRank(result, prevBestDist, rec.duplicate ? null : { state: identity.online ? 'sending' : 'off' });
  if (!rec.duplicate && identity.online) {
    const runId = result.runId;
    board.submit(result, { car: storage.data.garage.selected, careerRuns: storage.data.stats.runs })
      .then((res) => { if (lastResult && lastResult.runId === runId) showOverRank(result, prevBestDist, res); })
      .catch(() => { if (lastResult && lastResult.runId === runId) showOverRank(result, prevBestDist, { state: 'pending' }); });
  }
  hud.gameOver(result, Math.max(prevBest, storage.data.best), rec.isBest, { unlocked, capacity: cap, line: careerLine(cap), newCars, newPaints });
  haptics.fire('over');
  if (newCars.length || newPaints.length) setTimeout(() => haptics.fire('unlock'), 700);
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

if (isDebugEnabled()) document.documentElement.classList.add('dev'); // developer-only panels (sound check)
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
  window.LongDrive = { CONFIG, GARAGE, state, input, storage, renderer, loop, debug, hud, pad, audio, garage, applyCar, identity, welcome, install, haptics, cloud, board, get game() { return game; }, get lastResult() { return lastResult; } };
}

// ---------- Lifecycle ----------

// Checkpoint a run in progress, so a phone that closes the game in the
// background doesn't lose the distance driven (credited next launch).
let lastCheckpoint = { t: 0, m: -1 };
function checkpointRun(force) {
  if (!game || game.mode !== 'run' || !game.runStamp || !(state.is(STATES.PLAYING) || state.is(STATES.PAUSED))) return;
  const m = Math.floor(game.dist - game.runStartDist);
  const now = performance.now();
  if (!force && (now - lastCheckpoint.t < 15000 || m - lastCheckpoint.m < 100)) return;
  lastCheckpoint = { t: now, m };
  storage.checkpointRun(game.runStamp, m);
}
setInterval(() => checkpointRun(false), 5000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) checkpointRun(true);
  if (document.hidden && state.is(STATES.PLAYING)) state.go(STATES.PAUSED);
});
window.addEventListener('pagehide', () => {
  checkpointRun(true);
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
      if (what === 'start') haptics.fire('ghost');
      else if (what === 'charge') haptics.fire('charge');
    };
    game.hooks.crash = () => { audio.crash(); haptics.fire('crash'); };
    game.hooks.pass = (dLat, rel) => audio.pass(dLat, rel);
    game.hooks.steer = (dir, moved) => { audio.steer(dir, moved); haptics.fire(moved ? 'lane' : 'bump'); };

    hud.setCareer(careerLine(syncCapacity()));
    game.hooks.nearMiss = (points, combo, lat) => {
      const v = game.view;
      const side = lat < game.player.lat ? -1 : 1;
      hud.popup(points, v.x(game.player.lat, 0), v.Yp - v.H * 0.21, `NEAR MISS +${points}`, 'lime');
      audio.nearMiss(combo, side);
      haptics.fire('near');
    };
    game.resize(renderer.ctx, renderer.view.width, renderer.view.height);
    renderer.onResize((v) => game.resize(renderer.ctx, v.width, v.height));
    game.attract(7);
    // the save history (IndexedDB) may hold newer progress than the quick copy: check it first
    await Promise.race([storage.ready, new Promise((r) => setTimeout(r, 2000))]);
    if (storage.restoredFrom) hud.toast('Your progress was recovered from a backup');
    if (storage.restoredPrefs.length) audio.reloadSettings(); // sound settings came back with it
    // the phone closed the game mid-run last time: that run's distance still counts
    const interrupted = storage.settleInterruptedRun();
    if (interrupted > 0) setTimeout(() => hud.toast(`Last run was interrupted · ${(interrupted / 1000).toFixed(1)} km still counts`), 1200);
    refreshPlayer();
    storage.unlockByDistance(); // e.g. migrated distance already past a threshold
    await applyCar();           // the selected car + paint from the garage
    state.go(STATES.READY);
    hud.ready();
    if (storage.loadError && !storage.restoredFrom) unreadableNotice = true; // shown once the menu is up
    assetsReady = true;
    endSplash();
    if (!splash) showMenuIfReady();
    audio.autostart();          // music fades in now if the browser allows it; otherwise on the first tap
    syncName();
    // bring in progress made on another phone (merged — nothing earned is lost)
    cloud.pull().then(async (r) => {
      if (r.changed) { refreshPlayer(); hud.setHaptics(storage.data.settings.haptics !== false, haptics.support()); if (state.is(STATES.READY)) await applyCar(); }
      if (r.result === 'auth') { refreshPlayer(); hud.toast('Sign in again with your name + PIN (Settings)'); }
      board.flush(); // runs finished offline (or before the name was reserved) go to the world ranking
    });
  } catch (err) {
    const show = window.__LONGDRIVE_SHOW__;
    if (splash) splash.remove(); // never hide an error behind the opening
    if (show) show('Could not load game art: ' + (err && err.message ? err.message : String(err)));
    else throw err;
  }
}

boot();
window.__LONGDRIVE_BOOTED__ = CONFIG.version; // tells the loader which version is running
