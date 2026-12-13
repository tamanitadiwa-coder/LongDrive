// LongDrive — frame timing for device testing. GameCanvas records every
// display frame; the optional on-screen meter (Settings → Frame rate meter,
// test builds only) reads it twice a second.
export const perf = {
  fps: 0,          // display frames per second over the last half second
  workMs: 0,       // average JavaScript time per frame (simulation + recording the picture)
  worstMs: 0,      // slowest frame's JavaScript time in the last half second
  longFrames: 0,   // frames in the last half second that took over 1.5× the display interval
  cars: 0,
};

let frames = 0, work = 0, worst = 0, long = 0, windowStart = 0, lastFrame = 0;
export function recordFrame(now: number, workMs: number, cars: number) {
  if (!windowStart) windowStart = now;
  if (lastFrame && now - lastFrame > 25) long++;
  lastFrame = now;
  frames++;
  work += workMs;
  if (workMs > worst) worst = workMs;
  if (now - windowStart >= 500) {
    perf.fps = Math.round((frames * 1000) / (now - windowStart));
    perf.workMs = work / frames;
    perf.worstMs = worst;
    perf.longFrames = long;
    perf.cars = cars;
    frames = 0; work = 0; worst = 0; long = 0; windowStart = now;
  }
}
