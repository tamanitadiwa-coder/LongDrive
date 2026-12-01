// LongDrive — game controller support (Gamepad API, any brand).
//
// Works with every controller the browser exposes: PS4 DualShock 4, PS5
// DualSense, Xbox, and Bluetooth / third-party pads. Nothing is tied to a
// brand — buttons are read by POSITION:
//
//   Standard mapping (what Safari / Chrome / Edge / Firefox report for
//   known pads):
//     buttons[0]  bottom face button  — PlayStation ✕ · Xbox A · Nintendo B
//     buttons[1]  right face button   — PlayStation ○ · Xbox B
//     buttons[4]  left shoulder       — L1 / LB
//     buttons[9]  menu / start        — OPTIONS · Menu ☰ · +
//     buttons[12..15]  D-pad ↑ ↓ ← →
//     axes[0], axes[1]  left stick X / Y
//
//   Non-standard pads (mapping ""): same face/shoulder positions are tried;
//   the menu button falls back to buttons[7]; a D-pad reported as a "hat"
//   axis or as axes 6/7 is decoded too. Best effort — layouts vary.
//
// What each input does:
//   • During a run:  D-pad ←/→ or left stick = one lane per push;
//                    ✕ / A = GHOST (one charge per press, never on hold);
//                    L1 / LB = GHOST too; OPTIONS / Menu = pause.
//   • Menus (start, pause, game over, sound): ✕ / A = start / restart /
//     resume, or press the highlighted button; D-pad / stick ↑↓←→ = move
//     the highlight (and adjust sliders); ○ / B = back; OPTIONS = pause /
//     resume.
//
// Only CHANGES produce input (press edges, stick hysteresis), so a held
// button or stick never repeats. With several pads connected, the one
// that was used last is the active one. When no pad is connected the pads
// list is checked only about once a second (plus on connect events), to
// save battery.

import { INTENT } from './input.js';

const STD = { A: 0, B: 1, L1: 4, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

/** Decode a D-pad "hat" axis (−1 = up, then clockwise in 1/7 steps; > 1 = centred). */
function hat(v) {
  if (typeof v !== 'number' || v > 1.05 || v < -1.05) return { x: 0, y: 0 };
  const k = Math.round((v + 1) * 3.5); // 0 up, 1 up-right, 2 right, 3 down-right, 4 down, 5 down-left, 6 left, 7 up-left
  const X = [0, 1, 1, 1, 0, -1, -1, -1], Y = [-1, -1, 0, 1, 1, 1, 0, -1];
  return { x: X[k] || 0, y: Y[k] || 0 };
}

export function createGamepad({ input, cfg, canSteer, onConnect, onDisconnect }) {
  const supported = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';

  const info = {
    supported,
    connected: false,
    id: '',
    mapping: '',
    index: -1,
    count: 0,          // pads currently connected
    lx: 0,
    ly: 0,
    held: '',          // buttons/directions currently held (debug)
    last: '—',         // last input sent (debug)
    sent: 0,           // inputs sent this session
    polls: 0,          // getGamepads() calls (battery check in tests)
  };

  const prev = { a: false, b: false, menu: false, l1: false, left: false, right: false, up: false, down: false };
  let stickX = 0;      // −1 / 0 / +1 latched stick directions
  let stickY = 0;
  let lastLaneAt = -1e9;
  let idleTicks = 0;   // updates since the last scan while no pad is known
  let wake = true;     // a connect event asked for an immediate scan

  const pressed = (b) => !!b && (b.pressed || b.value > 0.5);

  /** Normalised view of one pad, whatever its mapping. */
  function readState(pad) {
    const b = pad.buttons || [];
    const ax = pad.axes || [];
    const s = {
      a: pressed(b[STD.A]),
      b: pressed(b[STD.B]),
      l1: pressed(b[STD.L1]),
      menu: false, up: false, down: false, left: false, right: false,
      x: ax.length > 0 ? ax[0] : 0,
      y: ax.length > 1 ? ax[1] : 0,
    };
    if (pad.mapping === 'standard' || b.length >= 17) {
      s.menu = pressed(b[STD.MENU]);
      s.up = pressed(b[STD.UP]);
      s.down = pressed(b[STD.DOWN]);
      s.left = pressed(b[STD.LEFT]);
      s.right = pressed(b[STD.RIGHT]);
    } else {
      // Non-standard fallback
      s.menu = pressed(b[9]) || (b.length <= 9 && pressed(b[7]));
      let dx = 0, dy = 0;
      if (ax.length > 9) ({ x: dx, y: dy } = hat(ax[9]));          // common "hat switch" axis
      if (!dx && !dy && ax.length >= 8) { dx = Math.round(ax[6] || 0); dy = Math.round(ax[7] || 0); }
      if (!dx && !dy && b.length >= 16) {
        dx = pressed(b[15]) ? 1 : pressed(b[14]) ? -1 : 0;
        dy = pressed(b[13]) ? 1 : pressed(b[12]) ? -1 : 0;
      }
      s.left = dx < 0; s.right = dx > 0; s.up = dy < 0; s.down = dy > 0;
    }
    return s;
  }

  function anyActivity(pad) {
    const s = readState(pad);
    return s.a || s.b || s.l1 || s.menu || s.left || s.right || s.up || s.down ||
      Math.abs(s.x) >= cfg.stickOn || Math.abs(s.y) >= cfg.stickOn;
  }

  function listPads() {
    info.polls++;
    let pads;
    try {
      pads = navigator.getGamepads();
    } catch (_) {
      return []; // blocked (e.g. permissions policy)
    }
    const out = [];
    if (pads) for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) out.push(pads[i]);
    return out;
  }

  function send(intent, now) {
    input.emit(intent, 'pad');
    info.sent++;
    info.last = intent;
    if (intent === INTENT.LEFT || intent === INTENT.RIGHT) lastLaneAt = now;
  }

  function resetEdges(pad) {
    // Treat whatever is held at (re)connection as already handled.
    const s = pad ? readState(pad) : null;
    for (const k of Object.keys(prev)) prev[k] = s ? !!s[k] : false;
    stickX = s && Math.abs(s.x) > cfg.stickOff ? Math.sign(s.x) : 0;
    stickY = s && Math.abs(s.y) > cfg.stickOff ? Math.sign(s.y) : 0;
  }

  function activate(pad) {
    info.connected = true;
    info.id = pad.id || 'Controller';
    info.mapping = pad.mapping || 'non-standard';
    info.index = pad.index;
    resetEdges(pad);
  }

  /** Hysteresis latch for one stick axis → −1 / 0 / +1 edge. */
  function latch(v, other, cur) {
    const a = Math.abs(v);
    const dominant = a > Math.abs(other) * cfg.stickDominance; // deliberate, not diagonal drift
    if (cur === 0 && a >= cfg.stickOn && dominant) return { dir: Math.sign(v), edge: Math.sign(v) };
    if (cur !== 0 && (a <= cfg.stickOff || Math.sign(v) === -cur)) {
      if (a >= cfg.stickOn && dominant) return { dir: Math.sign(v), edge: Math.sign(v) }; // flicked straight across
      return { dir: 0, edge: 0 };
    }
    return { dir: cur, edge: 0 };
  }

  function poll() {
    if (!supported) return;
    // Battery: with no pad known, scan only about once a second.
    if (!info.connected && !wake && ++idleTicks < 60) return;
    idleTicks = 0;
    wake = false;

    const now = performance.now();
    const pads = listPads();
    info.count = pads.length;

    if (!pads.length) {
      if (info.connected) {
        info.connected = false;
        info.held = '';
        info.lx = info.ly = 0;
        const lost = { id: info.id };
        info.index = -1;
        if (onDisconnect) onDisconnect(lost);
      }
      return;
    }

    let pad = pads.find((p) => p.index === info.index);
    if (!pad) {
      // The active pad went away while another is still connected: report the
      // loss first (the game pauses), then hand over to the remaining pad.
      if (info.connected && onDisconnect) onDisconnect({ id: info.id });
      pad = pads.find(anyActivity) || pads[0];
      activate(pad);
      if (onConnect) onConnect({ id: info.id, mapping: info.mapping });
      return;
    }
    // Several pads: whichever is used becomes the active one.
    if (pads.length > 1) {
      const other = pads.find((p) => p.index !== info.index && anyActivity(p));
      if (other) {
        activate(other);
        if (onConnect) onConnect({ id: info.id, mapping: info.mapping, switched: true });
        return;
      }
    }

    const s = readState(pad);
    info.lx = s.x;
    info.ly = s.y;
    const run = canSteer();

    // ---- sticks
    const lx = latch(s.x, s.y, stickX);
    stickX = lx.dir;
    const ly = latch(s.y, s.x, stickY);
    stickY = ly.dir;

    // ---- horizontal: lanes in a run, highlight / sliders on menus
    let h = 0;
    if (s.left && !prev.left) h = -1;
    else if (s.right && !prev.right) h = 1;
    else if (lx.edge) h = lx.edge;
    if (h) {
      if (run) {
        if (now - lastLaneAt >= cfg.cooldownMs) send(h < 0 ? INTENT.LEFT : INTENT.RIGHT, now);
      } else send(h < 0 ? INTENT.NAV_LEFT : INTENT.NAV_RIGHT, now);
    }
    // ---- vertical: menus only (never steers)
    let v = 0;
    if (s.up && !prev.up) v = -1;
    else if (s.down && !prev.down) v = 1;
    else if (ly.edge) v = ly.edge;
    if (v && !run) send(v < 0 ? INTENT.NAV_UP : INTENT.NAV_DOWN, now);

    // ---- buttons (press edges only, so holding never repeats)
    if (s.a && !prev.a) send(run ? INTENT.GHOST : INTENT.CONFIRM, now);
    if (s.l1 && !prev.l1 && run) send(INTENT.GHOST, now);
    if (s.menu && !prev.menu) send(INTENT.PAUSE, now);
    if (s.b && !prev.b && !run) send(INTENT.BACK, now);

    for (const k of Object.keys(prev)) prev[k] = !!s[k];

    let held = '';
    if (s.left) held += '◀ ';
    if (s.right) held += '▶ ';
    if (s.up) held += '▲ ';
    if (s.down) held += '▼ ';
    if (stickX) held += stickX < 0 ? 'stick◀ ' : 'stick▶ ';
    if (stickY) held += stickY < 0 ? 'stick▲ ' : 'stick▼ ';
    if (s.a) held += '✕/A ';
    if (s.b) held += '○/B ';
    if (s.menu) held += 'MENU ';
    if (s.l1) held += 'L1 ';
    info.held = held.trim();
  }

  // Connection events make the next update scan at once; polling remains the
  // source of truth (Safari may only expose a pad after its first press).
  if (supported) {
    window.addEventListener('gamepadconnected', () => { wake = true; });
    window.addEventListener('gamepaddisconnected', () => { wake = true; });
  }

  return { info, poll };
}
