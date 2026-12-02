// LongDrive — input system.
//
// Turns raw touches, mouse drags and key presses into simple intentions.
// The game never needs to know which device an intention came from.
//
//   Lane intentions ('left' / 'right')  → small time-limited buffer
//   Action intentions ('confirm' / 'pause') → drained every update
//
// SWIPE RULES (mobile primary control)
//  • A lane change fires the moment the finger has travelled far enough
//    horizontally — we do NOT wait for the finger to lift. This is what
//    makes it feel instant.
//  • Each finger-press can fire at most ONE lane change. Continuing to
//    drag, wobbling, or dragging back does nothing until the finger lifts.
//  • A short press with almost no movement is a tap → 'confirm'
//    (used for start / restart, never for steering).
//  • Quick successive swipes are kept in a small buffer so none are lost
//    while a lane change is still animating.

export const INTENT = Object.freeze({
  LEFT: 'left',
  RIGHT: 'right',
  CONFIRM: 'confirm',
  PAUSE: 'pause',
  GHOST: 'ghost',
  // Menu navigation (game controllers): move the highlight / adjust sliders, go back.
  NAV_UP: 'navUp',
  NAV_DOWN: 'navDown',
  NAV_LEFT: 'navLeft',
  NAV_RIGHT: 'navRight',
  BACK: 'back',
});

const KEYMAP = Object.freeze({
  ArrowLeft: INTENT.LEFT,
  KeyA: INTENT.LEFT,
  ArrowRight: INTENT.RIGHT,
  KeyD: INTENT.RIGHT,
  Space: INTENT.CONFIRM,
  Enter: INTENT.CONFIRM,
  Escape: INTENT.PAUSE,
  KeyP: INTENT.PAUSE,
  ShiftLeft: INTENT.GHOST,
  ShiftRight: INTENT.GHOST,
  ArrowUp: INTENT.NAV_UP,     // menus: move the highlight (like the D-pad)
  ArrowDown: INTENT.NAV_DOWN,
});

// Event timestamps should share performance.now()'s clock; guard against
// older engines that used epoch time.
function eventTime(e) {
  const now = performance.now();
  const t = e && e.timeStamp;
  return typeof t === 'number' && t > 0 && t <= now + 1000 ? t : now;
}

export function createInput(target, cfg) {
  const pointers = new Map(); // pointerId → gesture record
  const actions = [];          // pending 'confirm' / 'pause'
  const laneQueue = [];        // pending { dir, t, recv, source }
  const recent = [];           // last few intents, for the debug overlay
  const stats = { swipes: 0, taps: 0, keys: 0, left: 0, right: 0, droppedFull: 0, droppedExpired: 0 };
  // Touch feedback hooks (main.js): called synchronously INSIDE the touch
  // event, because iOS only allows its haptic tick there.
  //   down(x, y)          a finger touched the steering surface
  //   swipe(dir, x, y)    that finger just fired a lane change
  //   up()                the finger lifted / was cancelled
  const hooks = {};
  const callHook = (name, ...args) => { try { if (hooks[name]) hooks[name](...args); } catch (_) { /* feedback must never break steering */ } };

  function remember(type, source, t) {
    recent.push({ type, source, t });
    if (recent.length > 6) recent.shift();
  }

  function pushLane(dir, t, source) {
    remember(dir, source, t);
    stats[dir]++;
    if (laneQueue.length >= cfg.laneBufferSize) {
      stats.droppedFull++; // keep the earlier, intended sequence
      return;
    }
    // t = when the finger/key actually moved (event time)
    // recv = when our code received it (used for buffer expiry)
    laneQueue.push({ dir, t, recv: performance.now(), source });
  }

  function pushAction(type, t, source) {
    remember(type, source, t);
    actions.push({ type, t, source });
  }

  // ---------- Pointer (touch + mouse) ----------

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Let real links/buttons work normally (pointer capture would swallow their click).
    if (e.target && e.target.closest && e.target.closest('a, button, input, select, textarea, label, [data-ui]')) return;
    pointers.set(e.pointerId, {
      x0: e.clientX,
      y0: e.clientY,
      t0: eventTime(e),
      fired: false,
      maxTravel: 0,
      touch: e.pointerType !== 'mouse',
    });
    if (e.pointerType !== 'mouse') callHook('down', e.clientX, e.clientY);
    // Keep receiving moves even if the finger leaves the canvas.
    try { target.setPointerCapture(e.pointerId); } catch (_) { /* not critical */ }
  }

  function tryFire(g, x, y, t, source) {
    if (g.fired) return;
    const dx = x - g.x0;
    const dy = y - g.y0;
    const adx = Math.abs(dx);
    if (adx >= cfg.swipeMinPx && adx > Math.abs(dy) * cfg.swipeDominance) {
      g.fired = true; // one gesture → one lane change, no matter what follows
      stats.swipes++;
      pushLane(dx < 0 ? INTENT.LEFT : INTENT.RIGHT, t, source);
      if (g.touch) callHook('swipe', dx < 0 ? INTENT.LEFT : INTENT.RIGHT, x, y);
    }
  }

  function onPointerMove(e) {
    const g = pointers.get(e.pointerId);
    if (!g) return;
    const travel = Math.hypot(e.clientX - g.x0, e.clientY - g.y0);
    if (travel > g.maxTravel) g.maxTravel = travel;
    tryFire(g, e.clientX, e.clientY, eventTime(e), e.pointerType === 'mouse' ? 'drag' : 'swipe');
  }

  function onPointerUp(e) {
    const g = pointers.get(e.pointerId);
    if (!g) return;
    pointers.delete(e.pointerId);
    const t = eventTime(e);
    if (g.touch) callHook('up');

    // A very fast flick can lift before any move event crossed the line.
    tryFire(g, e.clientX, e.clientY, t, e.pointerType === 'mouse' ? 'drag' : 'swipe');
    if (g.fired) return;

    const travel = Math.max(g.maxTravel, Math.hypot(e.clientX - g.x0, e.clientY - g.y0));
    if (travel <= cfg.tapMaxPx && t - g.t0 <= cfg.tapMaxMs) {
      stats.taps++;
      pushAction(INTENT.CONFIRM, t, e.pointerType === 'mouse' ? 'click' : 'tap');
    }
  }

  function onPointerCancel(e) {
    const g = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (g && g.touch) callHook('up');
  }

  target.addEventListener('pointerdown', onPointerDown);
  target.addEventListener('pointermove', onPointerMove);
  target.addEventListener('pointerup', onPointerUp);
  target.addEventListener('pointercancel', onPointerCancel);

  // ---------- Keyboard ----------

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts alone
    const tgt = e.target;
    if (tgt && (tgt.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(tgt.type) || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return; // typing a name
    const intent = KEYMAP[e.code];
    if (!intent) return;
    e.preventDefault(); // stop arrows/space scrolling the page
    if (e.repeat) return; // holding a key = one press only
    stats.keys++;
    const t = eventTime(e);
    if (intent === INTENT.LEFT || intent === INTENT.RIGHT) pushLane(intent, t, 'key');
    else pushAction(intent, t, 'key');
  }
  window.addEventListener('keydown', onKeyDown);

  // ---------- Block browser gestures (belt and braces with CSS) ----------

  const block = (e) => e.preventDefault();
  // Non-passive so preventDefault actually stops Safari scrolling/bouncing.
  // Panels marked data-scroll (Settings) may scroll vertically.
  document.addEventListener('touchmove', (e) => {
    const sc = e.target && e.target.closest && e.target.closest('[data-scroll]');
    if (sc && sc.scrollHeight > sc.clientHeight) return;
    e.preventDefault();
  }, { passive: false });
  // Safari-only pinch gesture events.
  document.addEventListener('gesturestart', block);
  document.addEventListener('gesturechange', block);
  document.addEventListener('dblclick', block);
  document.addEventListener('contextmenu', block);

  // Fingers "lost" when the app is backgrounded or a system sheet appears.
  function releaseAll() {
    pointers.clear();
  }
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', releaseAll);

  // ---------- Public API ----------

  function dropExpired(now) {
    while (laneQueue.length && now - laneQueue[0].recv > cfg.laneBufferTtlMs) {
      laneQueue.shift();
      stats.droppedExpired++;
    }
  }

  return {
    stats,
    recent,
    hooks,

    /**
     * Feed an intention from another device (e.g. a game controller) into
     * the same pipeline as swipes and keys.
     */
    emit(intent, source) {
      const t = performance.now();
      if (intent === INTENT.LEFT || intent === INTENT.RIGHT) pushLane(intent, t, source);
      else pushAction(intent, t, source);
    },

    /** All pending actions, oldest first. Empties the list. */
    takeActions() {
      return actions.splice(0, actions.length);
    },

    lanes: {
      /** Next lane change still within its time window, or null. */
      take(now = performance.now()) {
        dropExpired(now);
        return laneQueue.shift() || null;
      },
      get length() {
        return laneQueue.length;
      },
      clear() {
        laneQueue.length = 0;
      },
    },

    /** Forget everything pending (e.g. on state change). */
    reset() {
      actions.length = 0;
      laneQueue.length = 0;
      pointers.clear();
    },

    get activePointers() {
      return pointers.size;
    },
  };
}
