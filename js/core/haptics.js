// LongDrive — vibration (haptic feedback).
//
// Two real browser mechanisms, used only where the browser actually has them:
//   • CONTROLLER rumble — Gamepad API `vibrationActuator.playEffect('dual-rumble')`
//     (Chrome / Edge on desktop and Android with most Xbox, PlayStation and
//     many Bluetooth pads). Older `hapticActuators[0].pulse()` as a fallback.
//   • PHONE vibration — `navigator.vibrate()` (Android browsers such as
//     Chrome, Samsung Internet, Firefox).
// iPhone Safari (and every iOS browser) has NO web vibration API at all, so
// a phone on iOS never vibrates; a controller connected to an iPhone only
// rumbles if that Safari version exposes rumble (most don't). In those cases
// nothing happens — sound and visuals carry the feedback, as before.
//
// Short pulses only, never continuous; a minimum gap stops pile-ups; any
// vibration is cut on pause, game over screen changes, leaving the app and
// controller disconnects. Player setting: Settings → Vibration (saved).

// ms: phone pattern (vibrate on / off / on …) · pad: controller rumble
const PATTERNS = {
  bump:   { ms: [22], pad: { duration: 45, strongMagnitude: 0.15, weakMagnitude: 0.5 }, gap: 120 },
  lane:   { ms: [8], pad: { duration: 25, strongMagnitude: 0.0, weakMagnitude: 0.22 }, gap: 90 },
  near:   { ms: [18], pad: { duration: 55, strongMagnitude: 0.1, weakMagnitude: 0.45 }, gap: 90 },
  charge: { ms: [14, 50, 14], pad: { duration: 70, strongMagnitude: 0.0, weakMagnitude: 0.5 }, gap: 150 },
  ghost:  { ms: [40, 35, 90], pad: { duration: 260, strongMagnitude: 0.75, weakMagnitude: 0.65 }, gap: 300 },
  crash:  { ms: [120], pad: { duration: 200, strongMagnitude: 1.0, weakMagnitude: 0.85 }, gap: 0 },
  over:   { ms: [50, 90, 150], pad: { duration: 380, strongMagnitude: 0.5, weakMagnitude: 0.3 }, gap: 400 },
  unlock: { ms: [30, 60, 30, 60, 70], pad: { duration: 300, strongMagnitude: 0.35, weakMagnitude: 0.7 }, gap: 600 },
};

export function createHaptics({ getPad, isEnabled }) {
  const phone = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  const stats = { sent: 0, phone: 0, pad: 0, skipped: 0, last: '' };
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
    return { phone, pad, any: phone || pad };
  }

  function fire(kind) {
    const p = PATTERNS[kind];
    if (!p || !isEnabled()) return false;
    const now = performance.now();
    if (p.gap && now - lastAt < Math.min(p.gap, 140) && kind === lastKind) { stats.skipped++; return false; }
    if (now - lastAt < 60 && kind !== 'crash') { stats.skipped++; return false; }
    let sent = false;
    const act = padActuator();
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

  return { fire, stop, support, stats, patterns: Object.keys(PATTERNS) };
}
