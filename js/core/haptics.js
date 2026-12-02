// LongDrive — vibration (haptic feedback).
//
// Two real browser mechanisms, used only where the browser actually has them:
//   • CONTROLLER rumble — Gamepad API `vibrationActuator.playEffect('dual-rumble')`
//     (Chrome / Edge on desktop and Android with most Xbox, PlayStation and
//     many Bluetooth pads). Older `hapticActuators[0].pulse()` as a fallback.
//   • PHONE vibration — `navigator.vibrate()` (Android browsers such as
//     Chrome, Samsung Internet, Firefox).
//   • iPHONE: Safari (and every iOS browser — they all use Safari's engine)
//     has NO vibration API, and does not rumble controllers either
//     (WebKit bugs 263022 / 288839). The one thing iOS does have: the
//     system "tick" Safari plays when an <input type=checkbox switch> is
//     toggled (iOS 18+). LongDrive toggles a hidden one ONLY inside a real
//     touch on the steering surface (touch down, lane swipe) — best effort:
//     it is not a web standard, Apple may change or remove it (reports say
//     iOS 26.5 did), and it cannot be tested from a computer. When it does
//     nothing, the on-screen touch feedback (main.js) carries it.
//
// Short pulses only, never continuous; a minimum gap stops pile-ups; any
// vibration is cut on pause, game over screen changes, leaving the app and
// controller disconnects. Player setting: Settings → Vibration (saved).

// ms: phone pattern (vibrate on / off / on …) · pad: controller rumble
const PATTERNS = {
  bump:   { ms: [26], pad: { duration: 70, strongMagnitude: 0.35, weakMagnitude: 0.6 }, gap: 120 },
  // lane / engage were 8 ms and a 25 ms 22% rumble: too short for many phone
  // motors to spin up and for most pads to be felt at all
  lane:   { ms: [16], pad: { duration: 60, strongMagnitude: 0.2, weakMagnitude: 0.55 }, gap: 90 },
  engage: { ms: [10], pad: null, gap: 120 },
  near:   { ms: [18], pad: { duration: 55, strongMagnitude: 0.1, weakMagnitude: 0.45 }, gap: 90 },
  charge: { ms: [14, 50, 14], pad: { duration: 70, strongMagnitude: 0.0, weakMagnitude: 0.5 }, gap: 150 },
  ghost:  { ms: [40, 35, 90], pad: { duration: 260, strongMagnitude: 0.75, weakMagnitude: 0.65 }, gap: 300 },
  crash:  { ms: [120], pad: { duration: 200, strongMagnitude: 1.0, weakMagnitude: 0.85 }, gap: 0 },
  over:   { ms: [50, 90, 150], pad: { duration: 380, strongMagnitude: 0.5, weakMagnitude: 0.3 }, gap: 400 },
  unlock: { ms: [30, 60, 30, 60, 70], pad: { duration: 300, strongMagnitude: 0.35, weakMagnitude: 0.7 }, gap: 600 },
};

/** iPhone / iPad (also iPadOS that reports itself as a Mac). */
export function isIOS(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  return /iP(hone|od|ad)/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && (nav.maxTouchPoints || 0) > 1);
}

export function createHaptics({ getPad, isEnabled }) {
  const phone = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  const ios = !phone && isIOS();
  const stats = { sent: 0, phone: 0, pad: 0, ios: 0, skipped: 0, last: '' };

  // Hidden iOS switch: toggling it (via its label) asks iOS for its system tick.
  let iosLabel = null;
  function iosTick() {
    try {
      if (!iosLabel) {
        iosLabel = document.createElement('label');
        iosLabel.setAttribute('aria-hidden', 'true');
        iosLabel.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.setAttribute('switch', '');
        box.tabIndex = -1;
        iosLabel.appendChild(box);
        document.body.appendChild(iosLabel);
      }
      const prev = document.activeElement;
      iosLabel.click();
      // never leave keyboard focus on the hidden switch (keys would stop steering)
      const box = iosLabel.firstChild;
      if (document.activeElement === box) { box.blur(); if (prev && prev.focus && prev !== document.body) { try { prev.focus({ preventScroll: true }); } catch (_) {} } }
      stats.ios++;
      return true;
    } catch (_) { return false; }
  }
  let lastAt = 0;
  let lastKind = '';
  let lastAct = null; // the last controller that rumbled (to stop it even after it disconnects)

  function padActuator() {
    const p = getPad ? getPad() : null;
    if (!p) return null;
    if (p.vibrationActuator && typeof p.vibrationActuator.playEffect === 'function') return { kind: 'effect', a: p.vibrationActuator };
    if (p.hapticActuators && p.hapticActuators[0] && typeof p.hapticActuators[0].pulse === 'function') return { kind: 'pulse', a: p.hapticActuators[0] };
    return null;
  }

  /** What this device can do right now (for Settings). */
  function support() {
    const pad = !!padActuator();
    return { phone, pad, ios, any: phone || pad };
  }

  function fire(kind) {
    const p = PATTERNS[kind];
    if (!p || !isEnabled()) return false;
    const now = performance.now();
    if (p.gap && now - lastAt < Math.min(p.gap, 140) && kind === lastKind) { stats.skipped++; return false; }
    const afterEngage = lastKind === 'engage' && kind !== 'engage'; // a swipe right after touch-down still answers
    if (now - lastAt < 60 && kind !== 'crash' && !afterEngage) { stats.skipped++; return false; }
    let sent = false;
    const act = p.pad ? padActuator() : null;
    if (act) {
      lastAct = act;
      try {
        if (act.kind === 'effect') {
          const pr = act.a.playEffect('dual-rumble', { startDelay: 0, ...p.pad });
          if (pr && pr.catch) pr.catch(() => {});
        } else {
          act.a.pulse(Math.max(p.pad.strongMagnitude, p.pad.weakMagnitude), p.pad.duration);
        }
        stats.pad++;
        sent = true;
      } catch (_) { /* rumble refused: fine */ }
    }
    // Phone vibration only when no controller is doing it (one buzz, not two).
    // (browsers refuse — and complain — before the first tap on the page)
    const activated = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    if (!sent && phone && activated) {
      try {
        if (navigator.vibrate(p.ms)) { stats.phone++; sent = true; }
      } catch (_) {}
    }
    if (sent) { stats.sent++; stats.last = kind; lastAt = now; lastKind = kind; }
    return sent;
  }

  /**
   * Feedback for a finger on the steering surface. MUST be called from inside
   * the touch/pointer event itself: that is the only moment iOS allows its
   * tick, and it is also the lowest-latency moment on Android.
   * kind: 'engage' (finger down) or 'lane' (a swipe just changed lane).
   */
  function touch(kind) {
    if (!isEnabled() || !PATTERNS[kind]) return false;
    if (ios) {
      const now = performance.now();
      if (now - lastAt < 60 && !(lastKind === 'engage' && kind !== 'engage')) { stats.skipped++; return false; }
      if (!iosTick()) return false;
      stats.sent++; stats.last = kind; lastAt = now; lastKind = kind;
      return true;
    }
    return fire(kind);
  }

  function stop() {
    if (phone && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) { try { navigator.vibrate(0); } catch (_) {} }
    for (const act of new Set([padActuator(), lastAct].filter(Boolean))) {
      if (act.kind === 'effect' && typeof act.a.reset === 'function') {
        try { const pr = act.a.reset(); if (pr && pr.catch) pr.catch(() => {}); } catch (_) {}
      }
    }
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', stop);
  window.addEventListener('gamepaddisconnected', stop);

  return { fire, touch, stop, support, stats, patterns: Object.keys(PATTERNS), get ios() { return ios; } };
}
