// LongDrive — canvas setup.
//
// Keeps the canvas pin-sharp on any screen: the drawing buffer is sized
// to the real device pixels (up to CONFIG.render.maxDpr) while all drawing
// code works in ordinary CSS pixels. Re-sizes automatically when the
// window, orientation or Safari toolbar changes.

export function createRenderer(canvas, { maxDpr: initialMaxDpr }) {
  let maxDpr = initialMaxDpr;
  // alpha:false lets the browser skip compositing transparency — faster.
  const ctx = canvas.getContext('2d', { alpha: false });

  const view = {
    width: 0,   // CSS pixels
    height: 0,  // CSS pixels
    dpr: 1,     // device pixels per CSS pixel actually used
    resizes: 0,
  };

  const listeners = new Set();

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    const bw = Math.round(width * dpr);
    const bh = Math.round(height * dpr);
    if (canvas.width === bw && canvas.height === bh && view.dpr === dpr) return;

    canvas.width = bw;
    canvas.height = bh;
    view.width = width;
    view.height = height;
    view.dpr = dpr;
    view.resizes++;

    // From here on, 1 unit in drawing code = 1 CSS pixel.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;

    listeners.forEach((fn) => fn(view));
  }

  // Observe the canvas itself, plus the signals Safari uses for toolbar,
  // rotation and zoom changes. Resize is cheap if nothing changed.
  let pending = false;
  function scheduleResize() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      resize();
    });
  }

  if ('ResizeObserver' in window) {
    new ResizeObserver(scheduleResize).observe(canvas);
  }
  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleResize);
  }

  resize();

  return {
    ctx,
    view,
    resize,
    onResize(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Lower (or raise) the sharpness cap, e.g. when drawing is too slow. */
    setMaxDpr(n) {
      maxDpr = n;
      resize();
    },
    clear(color = '#000') {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, view.width, view.height);
    },
  };
}
