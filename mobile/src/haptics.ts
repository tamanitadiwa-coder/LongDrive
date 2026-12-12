// LongDrive — vibration. The browser game's feedback moments (lane, bump,
// near miss, Ghost charge, Ghost, crash, game over, unlock) mapped to the
// phone's native haptics through expo-haptics: real feedback on Android and
// on iPhone (where Safari has none). Same minimum gaps between repeats, so
// fast play never turns into one long buzz. Respects Settings → Vibration.
import * as Haptics from 'expo-haptics';

let enabled = true;
export function setHapticsEnabled(on: boolean) { enabled = on; }

type Kind = 'tick' | 'lane' | 'bump' | 'near' | 'charge' | 'ghost' | 'crash' | 'over' | 'unlock' | 'confirm';
const GAP_MS: Record<Kind, number> = { tick: 60, lane: 90, bump: 120, near: 90, charge: 150, ghost: 300, crash: 0, over: 400, unlock: 600, confirm: 120 };
const last: Partial<Record<Kind, number>> = {};
const safe = (p: Promise<unknown>) => { p.catch(() => {}); };
const later = (ms: number, f: () => void) => setTimeout(f, ms);

function play(kind: Kind) {
  const I = Haptics.ImpactFeedbackStyle, N = Haptics.NotificationFeedbackType;
  switch (kind) {
    case 'tick': safe(Haptics.selectionAsync()); break;
    case 'lane': safe(Haptics.impactAsync(I.Light)); break;
    case 'bump': safe(Haptics.impactAsync(I.Rigid)); break;
    case 'near': safe(Haptics.impactAsync(I.Medium)); break;
    case 'charge': safe(Haptics.impactAsync(I.Light)); later(64, () => safe(Haptics.impactAsync(I.Light))); break;
    case 'ghost': safe(Haptics.impactAsync(I.Heavy)); later(75, () => safe(Haptics.impactAsync(I.Medium))); break;
    case 'crash': safe(Haptics.notificationAsync(N.Error)); break;
    case 'over': safe(Haptics.impactAsync(I.Medium)); later(140, () => safe(Haptics.impactAsync(I.Heavy))); break;
    case 'unlock': safe(Haptics.notificationAsync(N.Success)); break;
    case 'confirm': safe(Haptics.impactAsync(I.Medium)); break;
  }
}

export function fire(kind: Kind) {
  if (!enabled) return;
  const now = Date.now();
  if (now - (last[kind] ?? 0) < GAP_MS[kind]) return;
  last[kind] = now;
  play(kind);
}

/** Short names used by the screens. */
export const haptics = {
  tick: () => fire('tick'),
  steer: () => fire('lane'),
  bump: () => fire('bump'),
  confirm: () => fire('confirm'),
};
