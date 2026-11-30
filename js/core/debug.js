// DRIVE — debug overlay and test harness. Loaded only with ?debug=1.
//
// Overlay: live timing, screen, state, input and storage information.
// Harness: a deliberately plain lane marker that responds to swipes/keys,
// so input feel can be judged on a real iPhone before any gameplay
// exists. It is a test tool, NOT game art — it is never shown to players.

import { STATES } from './state.js';

const LANE_CHANGE_SEC = 0.11; // placeholder; the real value is tuned in Stage 3

export function isDebugEnabled() {
  try {
    return new URLSearchParams(location.search).get('debug') === '1';
  } catch (_) {
    return false;
  }
}

export function createDebug({ stage, loop, renderer, state, input, storage, run, lanesCount, getSwStatus, getPersist }) {
  const el = document.createElement('pre');
  el.id = 'debug';
  stage.appendChild(el);

  // ---- Harness state (fixed-step simulated, like real gameplay will be) ----
  const marker = {
    lane: 1,          // current target lane (0..count-1)
    from: 1,          // lane we are moving from
    progress: 1,      // 0..1 through the current change (1 = settled)
    x: 1, prevX: 1,   // position in lane units, for interpolation
  };
  // Latency split in two so problems can be located:
  //  sys  = finger/key → our handler (browser + OS; not in our control)
  //  game = our handler → simulation acted on it (our code + buffer wait)
  const latency = { sys: 0, game: 0, worstGame: 0, count: 0 };
  let tick = 0, prevTick = 0;

  const smooth = (t) => t * t * (3 - 2 * t);

  function update(dt) {
    marker.prevX = marker.x;
    prevTick = tick;

    // Accept the next buffered lane change only once the current one is
    // (almost) finished — exactly how buffered input will work in-game.
    if (marker.progress >= 0.7) {
      const intent = input.lanes.take();
      if (intent) {
        const now = performance.now();
        latency.sys = intent.recv - intent.t;
        latency.game = now - intent.recv;
        latency.worstGame = Math.max(latency.worstGame, latency.game);
        latency.count++;
        const delta = intent.dir === 'left' ? -1 : 1;
        const next = Math.max(0, Math.min(lanesCount - 1, marker.lane + delta));
        if (next !== marker.lane) {
          marker.from = marker.x;
          marker.lane = next;
          marker.progress = 0;
        }
      }
    }

    if (marker.progress < 1) {
      marker.progress = Math.min(1, marker.progress + dt / LANE_CHANGE_SEC);
      marker.x = marker.from + (marker.lane - marker.from) * smooth(marker.progress);
    }

    tick = (tick + dt * 0.5) % 1; // one sweep every 2 s
    if (tick < prevTick) prevTick = tick; // avoid interpolating across the wrap
  }

  function render(alpha) {
    const { ctx, view } = renderer;
    const w = view.width;
    const h = view.height;
    const laneW = w / lanesCount;

    // Lane guides
    ctx.fillStyle = '#26282b';
    for (let i = 1; i < lanesCount; i++) {
      ctx.fillRect(Math.round(i * laneW) - 0.5, 0, 1, h);
    }

    // Lane marker (interpolated)
    const x = marker.prevX + (marker.x - marker.prevX) * alpha;
    const cx = (x + 0.5) * laneW;
    const mw = laneW * 0.42;
    const mh = mw * 1.6;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(cx - mw / 2, h * 0.78 - mh / 2, mw, mh, 8);
    else ctx.rect(cx - mw / 2, h * 0.78 - mh / 2, mw, mh);
    ctx.fill();

    // Smoothness ticker on the right edge (should glide, never stutter)
    const ty = (prevTick + (tick - prevTick) * alpha) * h;
    ctx.fillStyle = '#c6ff00';
    ctx.fillRect(w - 6, ty - 12, 3, 24);

    // Label
    ctx.fillStyle = '#5c6066';
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('DEBUG HARNESS — NOT GAMEPLAY', w / 2, h - 14 - safeBottom());
  }

  // Safe-area insets measured from a hidden probe element (custom
  // properties holding env() are not reliably resolved by getComputedStyle).
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;' +
    'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) ' +
    'env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);';
  document.body.appendChild(probe);
  const safe = { t: 0, r: 0, b: 0, l: 0 };
  function measureSafe() {
    const cs = getComputedStyle(probe);
    safe.t = Math.round(parseFloat(cs.paddingTop) || 0);
    safe.r = Math.round(parseFloat(cs.paddingRight) || 0);
    safe.b = Math.round(parseFloat(cs.paddingBottom) || 0);
    safe.l = Math.round(parseFloat(cs.paddingLeft) || 0);
  }
  measureSafe();
  function safeBottom() {
    return safe.b;
  }

  // Simulated crash so the run → game over → storage path can be tested
  // on a phone: while PLAYING, a tap ends the run.
  function handleAction(type) {
    if (type === 'confirm' && state.is(STATES.PLAYING)) {
      const score = Math.floor(run.time * 10);
      const best = storage.recordRun(score);
      run.lastScore = score;
      run.lastWasBest = best;
      state.go(STATES.GAME_OVER);
      return true;
    }
    return false;
  }

  // ---- Overlay text (refreshed 4×/s to keep the cost negligible) ----
  function insets() {
    return `${safe.t}/${safe.r}/${safe.b}/${safe.l}`;
  }

  function refresh() {
    measureSafe();
    const s = loop.stats;
    const v = renderer.view;
    const d = storage.data;
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const recent = input.recent.slice(-3).map((r) => `${r.type}(${r.source})`).join(' ') || '—';

    el.textContent = [
      `DRIVE debug                v${run.version}`,
      `fps ${s.fps}  frame ${s.frameMs.toFixed(1)}ms  worst ${s.worstFrameMs.toFixed(1)}ms`,
      `steps/frame ${s.stepsLastFrame}  total ${s.totalSteps}`,
      `state ${state.current}  run ${run.time.toFixed(1)}s`,
      `view ${v.width}×${v.height}  dpr ${v.dpr}  buf ${renderer.ctx.canvas.width}×${renderer.ctx.canvas.height}`,
      `window ${innerWidth}×${innerHeight}  safe t/r/b/l ${insets()}`,
      `standalone ${standalone}  sw ${getSwStatus()}`,
      `input swipes ${input.stats.swipes} taps ${input.stats.taps} keys ${input.stats.keys}`,
      `buffer ${input.lanes.length}  dropped full ${input.stats.droppedFull} expired ${input.stats.droppedExpired}`,
      `latency sys ${latency.sys.toFixed(1)}ms  game ${latency.game.toFixed(1)}ms  worst ${latency.worstGame.toFixed(1)}ms`,
      `recent ${recent}`,
      `storage ${storage.available ? 'ok' : 'UNAVAILABLE'}  persist ${getPersist()}${storage.loadError ? '  load error' : ''}`,
      `best ${d.best}  runs ${d.stats.runs}  last ${run.lastScore ?? '—'}${run.lastWasBest ? ' NEW BEST' : ''}`,
      `tap: start / end run / restart   esc,p: pause`,
    ].join('\n');
  }
  refresh();
  setInterval(refresh, 250);

  return { update, render, handleAction, marker, latency };
}
