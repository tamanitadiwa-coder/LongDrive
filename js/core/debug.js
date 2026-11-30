// LongDrive — debug overlay and test aids. Loaded only with ?debug=1.
//
// Overlay: live timing, screen, state, input, storage and offline info.
// Canvas aids (test tools only — never shown to players):
//  • a thin frame on the canvas edges, to check the canvas fits the screen
//  • a dashed box showing the safe area (notch / home indicator excluded)
//  • a large flash naming each swipe/key direction with its running count,
//    to check that one gesture produces exactly one input
//  • a lime ticker on the right edge that should glide without stutter
// No gameplay, lanes, road or vehicles are drawn here.

import { STATES } from './state.js';

const FLASH_SEC = 0.35;

export function isDebugEnabled() {
  try {
    return new URLSearchParams(location.search).get('debug') === '1';
  } catch (_) {
    return false;
  }
}

export function createDebug({ stage, loop, renderer, state, input, storage, run, getSwStatus, getPersist }) {
  const el = document.createElement('pre');
  el.id = 'debug';
  stage.appendChild(el);

  const loadedAt = new Date().toLocaleTimeString();

  // ---- Safe-area insets, measured from a hidden probe element ----
  // (custom properties holding env() are not reliably resolved by
  // getComputedStyle, so we read real padding instead)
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

  // ---- Visibility tracking (to confirm auto-pause on app switch) ----
  const vis = { hiddenCount: 0, lastAutoPause: '—' };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) vis.hiddenCount++;
  });
  state.onChange((next, prev) => {
    if (next === STATES.PAUSED && document.hidden) {
      vis.lastAutoPause = new Date().toLocaleTimeString();
    }
  });

  // ---- Input counting (drains the lane buffer; nothing moves) ----
  const counts = { left: 0, right: 0 };
  const flash = { text: '', age: FLASH_SEC };
  const latency = { sys: 0, game: 0, worstGame: 0 };
  let tick = 0, prevTick = 0;

  function update(dt) {
    prevTick = tick;
    tick = (tick + dt * 0.5) % 1; // one sweep every 2 s
    if (tick < prevTick) prevTick = tick; // avoid interpolating across the wrap

    let intent;
    while ((intent = input.lanes.take())) {
      const now = performance.now();
      latency.sys = intent.recv - intent.t;
      latency.game = now - intent.recv;
      latency.worstGame = Math.max(latency.worstGame, latency.game);
      counts[intent.dir]++;
      flash.text = `${intent.dir === 'left' ? '←  LEFT' : 'RIGHT  →'}  #${counts[intent.dir]}`;
      flash.age = 0;
    }
    if (flash.age < FLASH_SEC) flash.age += dt;
  }

  function render(alpha) {
    const { ctx, view } = renderer;
    const w = view.width;
    const h = view.height;

    // Canvas edge frame — all four edges should be visible on screen.
    ctx.strokeStyle = '#3a3d41';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

    // Safe area (content area that avoids notch / home indicator).
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#5c6066';
    ctx.strokeRect(safe.l + 0.5, safe.t + 0.5, w - safe.l - safe.r - 1, h - safe.t - safe.b - 1);
    ctx.restore();

    // Direction flash
    if (flash.age < FLASH_SEC) {
      ctx.globalAlpha = 1 - flash.age / FLASH_SEC;
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 28px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(flash.text, w / 2, h * 0.62);
      ctx.globalAlpha = 1;
    }

    // Smoothness ticker on the right edge (should glide, never stutter)
    const ty = (prevTick + (tick - prevTick) * alpha) * h;
    ctx.fillStyle = '#c6ff00';
    ctx.fillRect(w - 6, ty - 12, 3, 24);

    // Label
    ctx.fillStyle = '#5c6066';
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('DEBUG — NOT GAMEPLAY', w / 2, h - 14 - safe.b);
  }

  // Simulated run end so the run → game over → storage path can be
  // tested on a phone: while PLAYING, a tap ends the run.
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
  function refresh() {
    measureSafe();
    const s = loop.stats;
    const v = renderer.view;
    const d = storage.data;
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

    el.textContent = [
      `LongDrive debug   v${run.version}   loaded ${loadedAt}`,
      `fps ${s.fps}  frame ${s.frameMs.toFixed(1)}ms  worst ${s.worstFrameMs.toFixed(1)}ms`,
      `state ${state.current}  run ${run.time.toFixed(1)}s`,
      `view ${v.width}×${v.height}  dpr ${v.dpr}  window ${innerWidth}×${innerHeight}`,
      `safe top ${safe.t} right ${safe.r} bottom ${safe.b} left ${safe.l}`,
      `swipes L ${counts.left}  R ${counts.right}  (gestures ${input.stats.swipes})`,
      `taps ${input.stats.taps}  keys ${input.stats.keys}`,
      `latency sys ${latency.sys.toFixed(1)}ms  game ${latency.game.toFixed(1)}ms`,
      `hidden ${vis.hiddenCount}×  auto-paused ${vis.lastAutoPause}`,
      `online ${navigator.onLine}  standalone ${standalone}`,
      `offline cache ${getSwStatus()}`,
      `storage ${storage.available ? 'ok' : 'UNAVAILABLE'}  persist ${getPersist()}${storage.loadError ? '  load error' : ''}`,
      `best ${d.best}  runs ${d.stats.runs}  last ${run.lastScore ?? '—'}${run.lastWasBest ? ' NEW BEST' : ''}`,
      `tap: start / end test run / resume`,
    ].join('\n');
  }
  refresh();
  setInterval(refresh, 250);

  return { update, render, handleAction, counts, latency, vis, safe };
}
