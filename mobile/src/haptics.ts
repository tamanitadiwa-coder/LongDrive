// LongDrive — vibration. expo-haptics gives real haptic feedback on both
// Android and iPhone (unlike the browser game, where iPhone Safari has no
// vibration API). Always respects Settings → Vibration.
import * as Haptics from 'expo-haptics';

let enabled = true;
export function setHapticsEnabled(on: boolean) { enabled = on; }

const safe = (p: Promise<unknown>) => { p.catch(() => {}); };
export const haptics = {
  tick() { if (enabled) safe(Haptics.selectionAsync()); },
  steer() { if (enabled) safe(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)); },
  bump() { if (enabled) safe(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid)); },
  confirm() { if (enabled) safe(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)); },
};
