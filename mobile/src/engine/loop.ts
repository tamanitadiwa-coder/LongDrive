// LongDrive — fixed-step clock. Same rules as js/core/loop.js: the
// simulation always advances in 1/60 s steps, at most 8 per frame, and a
// stall longer than 0.25 s is cut short. Drawing gets `alpha` (0–1) to
// blend between the last two steps.
export interface StepClock {
  /** Feed the frame time (ms); returns the blend factor for drawing. */
  frame(nowMs: number, step: (dt: number) => void): number;
  reset(): void;
}

export function createStepClock(stepHz: number, maxFrameSec: number, maxSteps: number): StepClock {
  const dt = 1 / stepHz;
  let last = -1;
  let acc = 0;
  return {
    frame(nowMs, step) {
      if (last < 0) last = nowMs;
      let frame = (nowMs - last) / 1000;
      last = nowMs;
      if (frame > maxFrameSec) frame = maxFrameSec;
      if (frame < 0) frame = 0;
      acc += frame;
      let n = 0;
      while (acc >= dt && n < maxSteps) {
        step(dt);
        acc -= dt;
        n++;
      }
      if (n === maxSteps) acc = 0;
      return acc / dt;
    },
    reset() { last = -1; acc = 0; },
  };
}
