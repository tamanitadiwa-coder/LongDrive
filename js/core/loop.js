// LongDrive — fixed-timestep game loop.
//
// The simulation always advances in identical steps (1/60 s), no matter
// whether the screen refreshes at 30, 60 or 120 Hz. This keeps movement
// and collisions consistent and fair on every device.
// Rendering happens once per display frame and receives `alpha` (0–1):
// how far we are between the last two simulation steps, so drawing can
// blend positions smoothly.

export function createLoop({ stepHz, maxFrameSec, maxStepsPerFrame, update, render }) {
  const step = 1 / stepHz;
  let running = false;
  let rafId = 0;
  let last = 0;
  let acc = 0;

  // Timing stats for the debug overlay.
  const stats = {
    fps: 0,
    frameMs: 0,
    worstFrameMs: 0,
    stepsLastFrame: 0,
    totalSteps: 0,
    workMs: 0,       // smoothed time our code spends per frame (update + render)
  };
  let fpsFrames = 0;
  let fpsTime = 0;
  let worst = 0;

  function frame(nowMs) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);

    let dt = (nowMs - last) / 1000;
    last = nowMs;
    if (dt < 0) dt = 0;
    if (dt > maxFrameSec) dt = maxFrameSec; // never "jump" after a stall

    acc += dt;
    const w0 = performance.now();
    let steps = 0;
    while (acc >= step && steps < maxStepsPerFrame) {
      update(step);
      acc -= step;
      steps++;
    }
    if (steps === maxStepsPerFrame) acc = 0; // drop the backlog rather than spiral

    render(acc / step);
    stats.workMs += (performance.now() - w0 - stats.workMs) * 0.05;

    // Stats
    stats.stepsLastFrame = steps;
    stats.totalSteps += steps;
    stats.frameMs = dt * 1000;
    if (stats.frameMs > worst) worst = stats.frameMs;
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 0.5) {
      stats.fps = Math.round(fpsFrames / fpsTime);
      stats.worstFrameMs = worst;
      fpsFrames = 0;
      fpsTime = 0;
      worst = 0;
    }
  }

  return {
    stats,
    start() {
      if (running) return;
      running = true;
      acc = 0;
      last = performance.now();
      rafId = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(rafId);
    },
    get running() {
      return running;
    },
  };
}
