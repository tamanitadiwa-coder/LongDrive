// LongDrive — game controller support (Gamepad API), e.g. PS4 DualShock 4.
//
// Read once per fixed update (60×/s). Only CHANGES produce input, so a
// held button or a held stick can never repeat a lane change:
//  • D-pad ←/→: one lane per press.
//  • Left stick: one lane when it is pushed past `stickOn`; it must come
//    back inside `stickOff` before it can fire again (hysteresis). Small
//    drift inside the deadzone is ignored entirely.
//  • A short cooldown stops D-pad + stick (or a bouncing stick) from
//    doubling up.
//  • ✕ (Cross) = start / restart / resume, OPTIONS = pause / resume,
//    L1 = GHOST (once per press; only during an active run).
// Steering is only sent while a run is active (canSteer); directions held
// at other times are absorbed, so nothing fires the moment play resumes.
//
// Standard mapping (what Safari and Chrome report for a DualShock 4):
//   buttons[0] ✕   buttons[4] L1   buttons[9] OPTIONS   buttons[14] D-pad ←   buttons[15] D-pad →
//   axes[0] left stick X (−1 left … +1 right)

import { INTENT } from './input.js';

const BTN = { CROSS: 0, L1: 4, OPTIONS: 9, LEFT: 14, RIGHT: 15 };

export function createGamepad({ input, cfg, canSteer, onConnect, onDisconnect }) {
  const supported = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';

  const info = {
    supported,
    connected: false,
    id: '',
    mapping: '',
    index: -1,
    lx: 0,
    ly: 0,
    held: '',          // buttons/directions currently held (debug)
    last: '—',         // last input sent (debug)
    sent: 0,           // inputs sent this session
  };

  const prev = { cross: false, options: false, l1: false, left: false, right: false };
  let stickDir = 0;    // -1 / 0 / +1 latched stick direction
  let lastLaneAt = -1e9;

  function pressed(b) {
    return !!b && (b.pressed || b.value > 0.5);
  }

  function readPad() {
    let pads;
    try {
      pads = navigator.getGamepads();
    } catch (_) {
      return null; // blocked (e.g. permissions policy)
    }
    if (!pads) return null;
    // Prefer the pad we were already using, else the first connected one.
    if (info.index >= 0 && pads[info.index] && pads[info.index].connected) return pads[info.index];
    for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) return pads[i];
    return null;
  }

  function send(intent, now) {
    input.emit(intent, 'pad');
    info.sent++;
    info.last = intent;
    if (intent === INTENT.LEFT || intent === INTENT.RIGHT) lastLaneAt = now;
  }

  function resetEdges(pad) {
    // Treat whatever is held at (re)connection as already handled.
    const b = pad ? pad.buttons : [];
    prev.cross = pressed(b[BTN.CROSS]);
    prev.options = pressed(b[BTN.OPTIONS]);
    prev.l1 = pressed(b[BTN.L1]);
    prev.left = pressed(b[BTN.LEFT]);
    prev.right = pressed(b[BTN.RIGHT]);
    const x = pad && pad.axes && pad.axes.length ? pad.axes[0] : 0;
    stickDir = Math.abs(x) > cfg.stickOff ? Math.sign(x) : 0;
  }

  function poll() {
    if (!supported) return;
    const now = performance.now();
    const pad = readPad();

    if (!pad) {
      if (info.connected) {
        info.connected = false;
        info.held = '';
        info.lx = 0;
        const lost = { id: info.id };
        info.index = -1;
        if (onDisconnect) onDisconnect(lost);
      }
      return;
    }

    if (!info.connected || pad.index !== info.index) {
      info.connected = true;
      info.id = pad.id || 'Controller';
      info.mapping = pad.mapping || 'non-standard';
      info.index = pad.index;
      resetEdges(pad);
      if (onConnect) onConnect({ id: info.id, mapping: info.mapping });
      return;
    }

    const b = pad.buttons || [];
    const cross = pressed(b[BTN.CROSS]);
    const options = pressed(b[BTN.OPTIONS]);
    const l1 = pressed(b[BTN.L1]);
    const left = pressed(b[BTN.LEFT]);
    const right = pressed(b[BTN.RIGHT]);
    const x = pad.axes && pad.axes.length ? pad.axes[0] : 0;
    const y = pad.axes && pad.axes.length > 1 ? pad.axes[1] : 0;
    info.lx = x;
    info.ly = y;

    // ---- Stick: hysteresis latch (drift inside the deadzone never counts)
    let stickEdge = 0;
    const ax = Math.abs(x);
    // A lane change needs a deliberate SIDEWAYS push: up/down or diagonal
    // drift never counts (|x| must dominate |y|).
    const sideways = ax > Math.abs(y) * cfg.stickDominance;
    if (stickDir === 0 && ax >= cfg.stickOn && sideways) {
      stickDir = Math.sign(x);
      stickEdge = stickDir;
    } else if (stickDir !== 0 && (ax <= cfg.stickOff || Math.sign(x) === -stickDir)) {
      stickDir = 0;
      if (ax >= cfg.stickOn && sideways) { stickDir = Math.sign(x); stickEdge = stickDir; } // flicked straight across
    }

    // ---- Lane changes (press edges only)
    let lane = 0;
    if (left && !prev.left) lane = -1;
    else if (right && !prev.right) lane = 1;
    else if (stickEdge) lane = stickEdge;
    if (lane && canSteer() && now - lastLaneAt >= cfg.cooldownMs) {
      send(lane < 0 ? INTENT.LEFT : INTENT.RIGHT, now);
    }

    // ---- Buttons (press edges only)
    if (cross && !prev.cross) send(INTENT.CONFIRM, now);
    if (options && !prev.options) send(INTENT.PAUSE, now);
    if (l1 && !prev.l1 && canSteer()) send(INTENT.GHOST, now);

    prev.cross = cross;
    prev.options = options;
    prev.l1 = l1;
    prev.left = left;
    prev.right = right;

    let held = '';
    if (left) held += '◀ ';
    if (right) held += '▶ ';
    if (stickDir) held += stickDir < 0 ? 'stick◀ ' : 'stick▶ ';
    if (cross) held += '✕ ';
    if (options) held += 'OPT ';
    if (l1) held += 'L1 ';
    info.held = held.trim();
  }

  // Connection events help some browsers report sooner; polling is the
  // source of truth (Safari may only expose a pad after its first press).
  if (supported) {
    window.addEventListener('gamepadconnected', () => poll());
    window.addEventListener('gamepaddisconnected', () => poll());
  }

  return { info, poll };
}
