// LongDrive — touch steering. Same rules as the browser game
// (js/core/input.js):
//  • a lane change fires as soon as the finger has moved 22 px sideways,
//    and sideways movement beats vertical by 1.2× — no waiting for lift-off;
//  • each touch fires at most ONE lane change;
//  • a short press with almost no movement is a tap (never steering).
import { useMemo } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { CONFIG } from '../engine/config.generated';

interface Track { x0: number; y0: number; t0: number; fired: boolean; moved: number }

export function useSwipe(onLane: (dir: 'left' | 'right') => void, onTap?: () => void) {
  return useMemo(() => {
    const tracks = new Map<string, Track>();
    const cfg = CONFIG.input;
    const start = (e: GestureResponderEvent) => {
      for (const t of e.nativeEvent.changedTouches) {
        tracks.set(String(t.identifier), { x0: t.pageX, y0: t.pageY, t0: Date.now(), fired: false, moved: 0 });
      }
    };
    const move = (e: GestureResponderEvent) => {
      for (const t of e.nativeEvent.changedTouches) {
        const g = tracks.get(String(t.identifier));
        if (!g) continue;
        const dx = t.pageX - g.x0, dy = t.pageY - g.y0;
        g.moved = Math.max(g.moved, Math.hypot(dx, dy));
        if (g.fired) continue;
        const adx = Math.abs(dx);
        if (adx >= cfg.swipeMinPx && adx > Math.abs(dy) * cfg.swipeDominance) {
          g.fired = true;
          onLane(dx < 0 ? 'left' : 'right');
        }
      }
    };
    const end = (e: GestureResponderEvent) => {
      for (const t of e.nativeEvent.changedTouches) {
        const id = String(t.identifier);
        const g = tracks.get(id);
        tracks.delete(id);
        if (g && !g.fired && g.moved <= cfg.tapMaxPx && Date.now() - g.t0 <= cfg.tapMaxMs && onTap) onTap();
      }
    };
    const cancel = (e: GestureResponderEvent) => {
      for (const t of e.nativeEvent.changedTouches) tracks.delete(String(t.identifier));
    };
    return {
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderGrant: start,
      onResponderStart: start,
      onResponderMove: move,
      onResponderRelease: end,
      onResponderEnd: end,
      onResponderTerminate: cancel,
      onResponderTerminationRequest: () => false,
    };
  }, [onLane, onTap]);
}
