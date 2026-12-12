// LongDrive — lane-change buffer. Same policy as js/core/input.js: at most
// 2 queued changes (later ones are dropped, keeping the intended sequence)
// and a queued change older than 220 ms is discarded.
import { CONFIG } from '../engine/config.generated';
import type { LaneIntent, LaneSource } from '../engine/player';

export interface LaneQueue extends LaneSource {
  push(dir: 'left' | 'right'): void;
  clear(): void;
}

export function createLaneQueue(size = CONFIG.input.laneBufferSize, ttlMs = CONFIG.input.laneBufferTtlMs): LaneQueue {
  const q: LaneIntent[] = [];
  const now = () => performance.now();
  return {
    push(dir) {
      if (q.length >= size) return;
      q.push({ dir, recv: now() });
    },
    take() {
      const t = now();
      while (q.length && t - q[0].recv > ttlMs) q.shift();
      return q.shift() ?? null;
    },
    clear() { q.length = 0; },
  };
}
