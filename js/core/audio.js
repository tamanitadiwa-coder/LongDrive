// LongDrive — sound (Stage 2.2).
//
// Web Audio, local files only (assets/audio, made by tools/gen-audio.py).
//
// Signal path:
//   one-shots ─┐
//   engine ────┼─► sfx bus (SFX volume) ──┐
//   ghost hum ─┘                          ├─► master (mute) ─► limiter ─► speakers
//   music ─────────► music bus (MUSIC vol)┘
//
// iPhone / Safari rules: audio may only start after the player touches the
// screen or presses a key. The context is created early (silent) and is
// resumed inside the first real gesture (touchend / click / key) — and again
// after any interruption (phone call, app switch). Nothing plays before that.
//
// Silent switch (Stage 2.3 fix): v0.3.0 declared an "ambient" audio session,
// which tells iOS to silence the game whenever the ring/silent switch is on —
// the most likely reason players heard nothing. LongDrive now declares a
// "playback" session (iOS 17+), like a video app: it plays with the switch on
// silent, at media volume. iOS 16 and older: a silent HTML audio loop started
// inside the first tap does the same job.
// Volumes live in their own storage key and never touch the save data.

const SETTINGS_KEY = 'longdrive.audio';
const DEFAULTS = Object.freeze({ sfx: 0.8, music: 0.5, muted: false });

// Per-sound limits keep repeated events from stacking into noise.
//   max: voices of this sound at once · gap: minimum seconds between starts
//   steal: when full, cut the oldest voice instead of skipping the new one
const POLICY = {
  pass: { max: 2, gap: 0.11 },
  near: { max: 2, gap: 0.09, steal: true },
  energy: { max: 1, gap: 0.08, steal: true },
  crash: { max: 1, gap: 0.6 },
  ghostOn: { max: 1, gap: 0.25 },
  ghostOff: { max: 1, gap: 0.25 },
  ghostCharge: { max: 1, gap: 0.3, steal: true },
  uiTap: { max: 2, gap: 0.05 },
  uiStart: { max: 1, gap: 0.3 },
  gameOver: { max: 1, gap: 1.0 },
};
const GROUPS = { pass: ['pass1', 'pass2', 'pass3'], near: ['near1', 'near2'] };

function readSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return { ...DEFAULTS };
    const clamp = (v, d) => (typeof v === 'number' && isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
    return { sfx: clamp(raw.sfx, DEFAULTS.sfx), music: clamp(raw.music, DEFAULTS.music), muted: raw.muted === true };
  } catch (_) {
    return { ...DEFAULTS };
  }
}

export function createAudio({ version, base = 'assets/audio/' }) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const settings = readSettings();
  const stats = { played: {}, suppressed: {}, stolen: 0, unlocks: 0, decodeErrors: 0, gestures: 0, resumeFails: 0 };
  const a = {
    supported: !!AC,
    ctx: null,
    ready: false,      // every buffer decoded
    unlocked: false,   // a user gesture has started the context
    settings,
    stats,
    voices: [],        // live one-shots: { name, src, gain, t }
  };
  if (!AC) return Object.assign(a, noopApi());

  const errors = [];
  const logError = (where, e) => {
    const msg = `${where}: ${e && e.message ? e.message : String(e)}`;
    if (errors.length < 12 && !errors.includes(msg)) errors.push(msg);
  };
  let sessionType = 'n/a (browser has no audio-session API)';
  try {
    if (navigator.audioSession) {
      navigator.audioSession.type = 'playback';
      sessionType = navigator.audioSession.type || 'playback';
    }
  } catch (e) { logError('audio session', e); }

  let ctx;
  try {
    ctx = new AC({ latencyHint: 'interactive' });
  } catch (_) {
    return Object.assign(a, noopApi());
  }
  a.ctx = ctx;
  const now = () => ctx.currentTime;
  let hiddenSuspended = false;

  // ---- graph
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 8;
  limiter.ratio.value = 6;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.2;
  limiter.connect(ctx.destination);
  const master = ctx.createGain();
  master.connect(limiter);
  const sfxBus = ctx.createGain();
  const musicBus = ctx.createGain();
  sfxBus.connect(master);
  musicBus.connect(master);
  const pauseGain = ctx.createGain(); // fades all game sound on pause
  pauseGain.connect(sfxBus);
  const oneShots = ctx.createGain();
  oneShots.connect(pauseGain);
  // engine: two layers + wind → engine filter → engine gain
  const engFilter = ctx.createBiquadFilter();
  engFilter.type = 'lowpass';
  engFilter.frequency.value = 1400;
  engFilter.Q.value = 0.5;
  const engGain = ctx.createGain();
  engGain.gain.value = 0;
  engFilter.connect(engGain);
  engGain.connect(pauseGain);
  const musicDuck = ctx.createGain();
  musicDuck.connect(musicBus);

  function applyVolumes(ramp = 0.05) {
    const t = now();
    master.gain.setTargetAtTime(settings.muted ? 0 : 1, t, ramp);
    sfxBus.gain.setTargetAtTime(settings.sfx * settings.sfx, t, ramp); // perceptual curve
    musicBus.gain.setTargetAtTime(settings.music * settings.music * 0.55, t, ramp);
  }
  master.gain.value = settings.muted ? 0 : 1;
  sfxBus.gain.value = settings.sfx * settings.sfx;
  musicBus.gain.value = settings.music * settings.music * 0.55;

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {}
  }

  // ---- loading (in the background; the game never waits for sound)
  const buffers = {};
  let meta = {};
  a.loaded = (async () => {
    const q = `?v=${version}`;
    const res = await fetch(`${base}audio.json${q}`);
    meta = (await res.json()).sounds;
    await Promise.all(Object.entries(meta).map(async ([name, m]) => {
      try {
        const data = await (await fetch(base + m.file + q)).arrayBuffer();
        buffers[name] = await new Promise((resolve, reject) => {
          const p = ctx.decodeAudioData(data, resolve, reject);
          if (p && p.then) p.then(resolve, reject);
        });
      } catch (e) {
        stats.decodeErrors++;
        logError(`load ${m.file}`, e);
      }
    }));
    a.ready = true;
    a.filesTotal = Object.keys(meta).length;
    if (a.unlocked) onReady();
  })().catch((e) => { stats.decodeErrors++; logError('audio.json', e); });

  // ---- unlocking on the first gesture (and after interruptions)
  // "Unlocked" means the context is actually running after a real gesture —
  // not merely that we asked. iOS only honours resume() inside touchend /
  // click / key events, so we try on each of those until it runs.
  let silentEl = null;
  const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function markRunning() {
    if (ctx.state === 'running' && !a.unlocked) {
      a.unlocked = true;
      stats.unlocks++;
      if (a.ready) onReady();
    }
  }
  ctx.addEventListener ? ctx.addEventListener('statechange', markRunning) : (ctx.onstatechange = markRunning);
  let lastResume = 0;
  function unlock(e) {
    if (e && e.isTrusted === false) return;
    stats.gestures++;
    // iOS 16 and older: no audio-session API. A silent <audio> loop started in
    // the gesture moves the page into the "playback" category, so the silent
    // switch no longer mutes Web Audio.
    if (isIOS && !navigator.audioSession && !silentEl) {
      try {
        silentEl = new Audio(base + 'silence.mp3?v=' + version);
        silentEl.loop = true;
        silentEl.setAttribute('playsinline', '');
        const p = silentEl.play();
        if (p && p.catch) p.catch((err) => logError('silent loop', err));
      } catch (err) { logError('silent loop', err); }
    }
    if (ctx.state !== 'running' && !hiddenSuspended) {
      lastResume = performance.now();
      try {
        const p = ctx.resume();
        if (p && p.then) p.then(markRunning, (err) => { stats.resumeFails++; logError('resume', err); });
      } catch (err) { stats.resumeFails++; logError('resume', err); }
      // A one-sample silent buffer started inside the gesture (older iOS needs it).
      try {
        const b = ctx.createBuffer(1, 1, 22050);
        const s = ctx.createBufferSource();
        s.buffer = b;
        s.connect(ctx.destination);
        s.start(0);
      } catch (_) {}
    }
    markRunning();
  }
  for (const ev of ['touchend', 'click', 'keydown', 'pointerup', 'mouseup']) {
    window.addEventListener(ev, unlock, { capture: true, passive: true });
  }
  // Leaving the app: suspend everything (saves battery, nothing plays in the
  // background). Coming back resumes; iOS may wait for the next touch.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenSuspended = true;
      ctx.suspend().catch(() => {});
    } else if (hiddenSuspended) {
      hiddenSuspended = false;
      if (a.unlocked) ctx.resume().catch((err) => logError('resume after background', err));
    }
  });
  window.addEventListener('pagehide', () => { ctx.suspend().catch(() => {}); });

  function onReady() {
    if (wantMusic) startMusic();
  }
  function playingNow() {
    const out = a.voices.filter((v) => !v.stopping).map((v) => v.name);
    if (eng.on) out.push('engine');
    if (ghostHum) out.push('ghost hum');
    if (music) out.push('music');
    if (testLoops.length) out.push('test engine');
    return out;
  }

  // ---- sound check (diagnostics panel): plays even while the game is paused
  const testBus = ctx.createGain();
  testBus.connect(sfxBus);
  const testLoops = [];
  let lastTest = '';
  /** Called from a button tap (a real gesture), so it can unlock audio itself. */
  async function test(kind) {
    unlock();
    try { if (ctx.state !== 'running') await ctx.resume(); } catch (e) { logError('resume (test)', e); }
    markRunning();
    lastTest = `${kind} @ ${new Date().toLocaleTimeString()} — context ${ctx.state}`;
    if (ctx.state !== 'running') return false;
    const t = now();
    if (kind === 'tone') {
      // Pure oscillator: proves the speaker path without any sound files.
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 660;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.35, t + 0.02);
      g.gain.setValueAtTime(0.35, t + 0.45);
      g.gain.linearRampToValueAtTime(0, t + 0.6);
      o.connect(g); g.connect(testBus);
      o.start(t); o.stop(t + 0.65);
      return true;
    }
    if (!buffers.engineLow) { logError('test', new Error('sound files not loaded yet')); return false; }
    if (kind === 'engine') {
      for (const l of testLoops.splice(0)) stopLoop(l, 0.05);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 2400;
      f.connect(testBus);
      for (const [name, gain] of [['engineLow', 0.6], ['engineHigh', 0.35]]) {
        const l = loopSource(name, f, 0);
        l.g.gain.setTargetAtTime(gain, t, 0.08);
        // rev up and back down over 2.6 s
        l.src.playbackRate.setValueAtTime(0.7, t);
        l.src.playbackRate.linearRampToValueAtTime(1.6, t + 1.3);
        l.src.playbackRate.linearRampToValueAtTime(0.9, t + 2.5);
        l.g.gain.setTargetAtTime(0, t + 2.4, 0.12);
        l.src.stop(t + 3.2);
        testLoops.push(l);
      }
      setTimeout(() => testLoops.splice(0), 3300);
      return true;
    }
    if (kind === 'near') return play('near', { bus: 'test', vary: 0, gain: 0.9 }) || playDirect('near1');
    if (kind === 'ghost') {
      const ok = play('ghostOn', { bus: 'test', vary: 0 }) || playDirect('ghostOn');
      const hum = loopSource('ghostLoop', testBus, 0);
      if (hum) {
        hum.g.gain.setTargetAtTime(0.42, t + 0.1, 0.08);
        hum.g.gain.setTargetAtTime(0, t + 1.6, 0.1);
        hum.src.stop(t + 2.2);
        testLoops.push(hum);
        setTimeout(() => { const i = testLoops.indexOf(hum); if (i >= 0) testLoops.splice(i, 1); play('ghostOff', { bus: 'test', vary: 0 }); }, 1800);
      }
      return ok;
    }
    return false;
  }
  function playDirect(name) {
    // bypasses the repeat limits (used only by the sound check)
    const buf = buffers[name];
    if (!buf) return false;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(testBus);
    s.start();
    return true;
  }
  function diagnostics() {
    return {
      files: Object.keys(buffers).length,
      filesTotal: a.filesTotal || Object.keys(meta).length || 0,
      context: ctx.state,
      unlocked: a.unlocked,
      session: sessionType,
      muted: settings.muted,
      sfx: settings.sfx,
      music: settings.music,
      playing: playingNow(),
      lastTest,
      errors: errors.slice(),
      sampleRate: ctx.sampleRate,
    };
  }

  // ---- one-shots
  const lastStart = {};
  function pick(name) {
    const g = GROUPS[name];
    if (!g) return name;
    return g[(Math.random() * g.length) | 0];
  }
  /**
   * play('near', { gain, rate, pan }) → true if it actually started.
   * Small random pitch/level variation keeps repeats from sounding identical.
   */
  function play(name, opts = {}) {
    stats.played[name] = stats.played[name] || 0;
    // Before the first gesture nothing plays; while the app is in the
    // background nothing is queued (it would all fire at once on return).
    if (hiddenSuspended || ctx.state === 'closed') return false;
    const resuming = ctx.state !== 'running' && performance.now() - lastResume < 600;
    if (!(a.unlocked && ctx.state === 'running') && !resuming) return false;
    const pol = POLICY[name] || { max: 2, gap: 0.05 };
    const t = now();
    const live = a.voices.filter((v) => v.name === name && !v.stopping);
    if (lastStart[name] !== undefined && t - lastStart[name] < pol.gap) return suppress(name);
    if (live.length >= pol.max) {
      if (!pol.steal) return suppress(name);
      stopVoice(live[0], 0.03);
      stats.stolen++;
    }
    const buf = buffers[pick(name)];
    if (!buf) return suppress(name);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const vary = opts.vary === undefined ? 0.035 : opts.vary;
    src.playbackRate.value = (opts.rate || 1) * (1 + (Math.random() * 2 - 1) * vary);
    const g = ctx.createGain();
    g.gain.value = (opts.gain === undefined ? 1 : opts.gain) * (1 + (Math.random() * 2 - 1) * 0.08);
    let node = src;
    if (opts.pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, opts.pan));
      src.connect(p);
      node = p;
    }
    node.connect(g);
    g.connect(opts.bus === 'ui' ? sfxBus : opts.bus === 'test' ? testBus : oneShots);
    const v = { name, src, gain: g, t };
    a.voices.push(v);
    src.onended = () => {
      const i = a.voices.indexOf(v);
      if (i >= 0) a.voices.splice(i, 1);
      try { g.disconnect(); } catch (_) {}
    };
    src.start();
    lastStart[name] = t;
    stats.played[name]++;
    return true;
  }
  function suppress(name) {
    stats.suppressed[name] = (stats.suppressed[name] || 0) + 1;
    return false;
  }
  function stopVoice(v, fade = 0.04) {
    if (v.stopping) return;
    v.stopping = true;
    const t = now();
    try {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.linearRampToValueAtTime(0, t + fade);
      v.src.stop(t + fade + 0.01);
    } catch (_) {}
  }
  function stopOneShots(fade = 0.05, keepUi = true) {
    for (const v of a.voices.slice()) {
      if (keepUi && (v.name === 'uiTap' || v.name === 'uiStart')) continue;
      stopVoice(v, fade);
    }
  }

  // ---- loops (engine, wind, ghost hum, music)
  function loopSource(name, dest, gainValue = 1) {
    const buf = buffers[name];
    if (!buf) return null;
    const m = meta[name] || {};
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    if (m.loopEnd) {
      src.loopStart = m.loopStart;
      src.loopEnd = m.loopEnd;
    }
    const g = ctx.createGain();
    g.gain.value = gainValue;
    src.connect(g);
    g.connect(dest);
    src.start(now(), m.loopStart || 0);
    return { src, g };
  }
  function stopLoop(l, fade) {
    if (!l) return;
    const t = now();
    try {
      l.g.gain.cancelScheduledValues(t);
      l.g.gain.setValueAtTime(l.g.gain.value, t);
      l.g.gain.linearRampToValueAtTime(0, t + fade);
      l.src.stop(t + fade + 0.02);
    } catch (_) {}
  }

  // Engine: two firing layers crossfade with speed; pitch follows speed;
  // a "load" term (how fast speed is rising or falling) opens the filter
  // and lifts the level under acceleration and closes it when slowing.
  const eng = { on: false, low: null, high: null, wind: null, rate: 0, load: 0, smooth: 0, lastT: 0, winding: false };
  const SPEED_LO = 20, SPEED_HI = 58;
  function engineStart() {
    if (!a.ready || !a.unlocked) return;
    if (eng.on) engineStop(0.02);
    eng.low = loopSource('engineLow', engFilter, 0);
    eng.high = loopSource('engineHigh', engFilter, 0);
    eng.wind = loopSource('wind', pauseGain, 0);
    eng.on = !!eng.low;
    eng.winding = false;
    eng.smooth = 0;
    const t = now();
    engGain.gain.cancelScheduledValues(t);
    engGain.gain.setValueAtTime(0, t);
    engGain.gain.linearRampToValueAtTime(0.62, t + 0.35);
  }
  function engineStop(fade = 0.25) {
    if (!eng.on) return;
    stopLoop(eng.low, fade);
    stopLoop(eng.high, fade);
    stopLoop(eng.wind, fade);
    eng.low = eng.high = eng.wind = null;
    eng.on = false;
  }
  /** Called every frame with the world speed (m/s); throttled to ~30 Hz. */
  let runActive = false;
  function engineUpdate(speed, ghostActive) {
    if (!eng.on && runActive && a.ready && a.unlocked) engineStart(); // sound finished loading mid-run
    if (!eng.on || eng.winding) return;
    const t = now();
    if (t - eng.lastT < 0.033) return;
    const dt = eng.lastT ? Math.min(0.2, t - eng.lastT) : 0.033;
    eng.lastT = t;
    if (!eng.smooth) eng.smooth = speed;
    eng.smooth += (speed - eng.smooth) * Math.min(1, dt / 0.6);
    const load = Math.max(-1, Math.min(1, (speed - eng.smooth) / 3));
    eng.load = load;
    const u = Math.max(0, Math.min(1, (speed - SPEED_LO) / (SPEED_HI - SPEED_LO)));
    const rate = 0.68 + 0.92 * u + 0.06 * Math.max(0, load);
    eng.rate = rate;
    const tc = 0.12;
    eng.low.src.playbackRate.setTargetAtTime(rate, t, tc);
    eng.high.src.playbackRate.setTargetAtTime(rate, t, tc);
    eng.low.g.gain.setTargetAtTime(0.62 * (1 - 0.45 * u) * (1 + 0.25 * Math.max(0, load)), t, tc);
    eng.high.g.gain.setTargetAtTime((0.10 + 0.34 * u) * (1 + 0.5 * Math.max(0, load)) * (1 + 0.3 * Math.min(0, load)), t, tc);
    eng.wind.g.gain.setTargetAtTime(0.04 + 0.26 * u * u, t, 0.2);
    eng.wind.src.playbackRate.setTargetAtTime(0.85 + 0.35 * u, t, 0.2);
    const cutoff = (ghostActive ? 650 : 1100 + 2600 * u) * (1 + 0.45 * load);
    engFilter.frequency.setTargetAtTime(Math.max(300, cutoff), t, 0.08);
  }
  /** Crash: the engine winds down and fades instead of cutting out. */
  function engineWindDown() {
    if (!eng.on) return;
    eng.winding = true;
    const t = now();
    for (const l of [eng.low, eng.high]) {
      l.src.playbackRate.cancelScheduledValues(t);
      l.src.playbackRate.setValueAtTime(l.src.playbackRate.value, t);
      l.src.playbackRate.linearRampToValueAtTime(0.38, t + 0.9);
    }
    engFilter.frequency.setTargetAtTime(420, t, 0.25);
    engineStop(1.1);
  }

  let ghostHum = null;
  function ghostStart() {
    if (!a.ready || !a.unlocked) return;
    if (ghostHum) stopLoop(ghostHum, 0.05);
    ghostHum = loopSource('ghostLoop', pauseGain, 0);
    if (ghostHum) ghostHum.g.gain.setTargetAtTime(0.42, now(), 0.08);
  }
  function ghostStop(fade = 0.25) {
    stopLoop(ghostHum, fade);
    ghostHum = null;
  }

  // Music: optional, original, loops for the whole session (menu and runs).
  let music = null;
  let wantMusic = false;
  function startMusic() {
    wantMusic = true;
    if (music || !a.ready || !a.unlocked || settings.music <= 0) return;
    music = loopSource('music', musicDuck, 0);
    if (music) music.g.gain.setTargetAtTime(1, now(), 0.8);
  }
  function stopMusic(fade = 0.5) {
    stopLoop(music, fade);
    music = null;
  }
  function duckMusic(level, sec) {
    const t = now();
    musicDuck.gain.cancelScheduledValues(t);
    musicDuck.gain.setTargetAtTime(level, t, 0.15);
    if (sec) musicDuck.gain.setTargetAtTime(1, t + sec, 0.6);
  }

  // ---- game-facing API
  Object.assign(a, {
    unlock,
    play,
    test,
    diagnostics,
    setSfx(v) { settings.sfx = Math.min(1, Math.max(0, +v || 0)); applyVolumes(); saveSettings(); },
    setMusic(v) {
      settings.music = Math.min(1, Math.max(0, +v || 0));
      applyVolumes();
      saveSettings();
      if (settings.music <= 0) stopMusic(0.3);
      else if (wantMusic) startMusic();
    },
    setMuted(m) { settings.muted = !!m; applyVolumes(0.03); saveSettings(); },
    toggleMute() { a.setMuted(!settings.muted); return settings.muted; },
    music: { start: startMusic, stop: stopMusic, duck: duckMusic },

    /** A run begins (also used after restart). */
    runStart() {
      runActive = true;
      stopOneShots(0.03);
      ghostStop(0.03);
      setPause(false, 0.05);
      engineStart();
      duckMusic(1);
    },
    engine: engineUpdate,
    crash() {
      runActive = false;
      ghostStop(0.1);
      engineWindDown();
      play('crash', { vary: 0.02 });
      duckMusic(0.35, 2.6);
    },
    gameOver() { play('gameOver', { vary: 0 }); },
    pause() { setPause(true); duckMusic(0.4); },
    resume() { setPause(false); duckMusic(1); },
    /** Leaving a run without a crash (restart from pause, back to menu). */
    stopRun() { runActive = false; stopOneShots(0.05); ghostStop(0.05); engineStop(0.15); setPause(false, 0.05); },
    ghost(evt, energy) {
      if (evt === 'start') { play('ghostOn', { vary: 0.01 }); ghostStart(); }
      else if (evt === 'end') { ghostStop(0.3); play('ghostOff', { vary: 0.01 }); }
      else if (evt === 'charge') play('ghostCharge', { vary: 0 });
      else if (evt === 'full') play('ghostCharge', { rate: 0.75, gain: 0.45, vary: 0 });
      else if (evt === 'energy') play('energy', { vary: 0, gain: 0.55, rate: 1 + 0.12 * Math.max(0, (energy || 1) - 1) });
    },
    nearMiss(combo, side) {
      play('near', { gain: 0.85, pan: side * 0.55, rate: 1 + Math.min(combo, 8) * 0.012 });
    },
    /** A car passes the player. dLat: metres sideways (+ = right), rel: closing speed m/s. */
    pass(dLat, rel) {
      const ad = Math.abs(dLat);
      if (ad > 6.5) return;
      const k = Math.max(0, 1 - ad / 7.5);
      const loud = Math.min(1, Math.max(0.25, rel / 30));
      play('pass', { gain: 0.5 * k * k * loud, pan: Math.sign(dLat) * Math.min(0.8, ad / 6), rate: 0.9 + 0.2 * loud });
    },
    ui(kind = 'tap') { play(kind === 'start' ? 'uiStart' : 'uiTap', { bus: 'ui', gain: kind === 'start' ? 0.7 : 0.5 }); },

    /** Test/diagnostic meter on the final output (peak + RMS every 40 ms). */
    meter() {
      const an = ctx.createAnalyser();
      an.fftSize = 2048;
      limiter.connect(an);
      const buf = new Float32Array(an.fftSize);
      const m = { peak: 0, rms: [] };
      const id = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let pk = 0, sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > pk) pk = v; sum += v * v; }
        if (pk > m.peak) m.peak = pk;
        m.rms.push(Math.sqrt(sum / buf.length));
      }, 40);
      m.stop = () => { clearInterval(id); try { limiter.disconnect(an); } catch (_) {} return { peak: m.peak, rms: m.rms }; };
      return m;
    },

    debugState() {
      return {
        ctx: ctx.state, unlocked: a.unlocked, ready: a.ready, buffers: Object.keys(buffers).length,
        voices: a.voices.filter((v) => !v.stopping).length, voiceNames: a.voices.filter((v) => !v.stopping).map((v) => v.name),
        engineOn: eng.on, engineRate: +eng.rate.toFixed(3), engineLoad: +eng.load.toFixed(3),
        engineGain: +engGain.gain.value.toFixed(3), pauseGain: +pauseGain.gain.value.toFixed(3),
        ghostHum: !!ghostHum, music: !!music, session: sessionType, errors: errors.slice(), musicDuck: +musicDuck.gain.value.toFixed(3),
        master: +master.gain.value.toFixed(3), sfxBus: +sfxBus.gain.value.toFixed(3), musicBus: +musicBus.gain.value.toFixed(3),
        settings: { ...settings }, stats: JSON.parse(JSON.stringify(stats)),
      };
    },
  });

  function setPause(on, fade = 0.12) {
    const t = now();
    pauseGain.gain.cancelScheduledValues(t);
    pauseGain.gain.setValueAtTime(pauseGain.gain.value, t);
    pauseGain.gain.linearRampToValueAtTime(on ? 0 : 1, t + fade);
    if (on) stopOneShots(fade);
  }

  return a;
}

function noopApi() {
  const f = () => {};
  return {
    unlock: f, play: () => false, setSfx: f, setMusic: f, setMuted: f, toggleMute: () => false,
    music: { start: f, stop: f, duck: f }, runStart: f, engine: f, crash: f, gameOver: f, pause: f, resume: f,
    stopRun: f, ghost: f, nearMiss: f, pass: f, ui: f, debugState: () => ({ ctx: 'unsupported' }),
    test: async () => false,
    diagnostics: () => ({ files: 0, filesTotal: 0, context: 'unsupported (no Web Audio)', unlocked: false, session: 'unsupported', muted: false, sfx: 0, music: 0, playing: [], lastTest: '', errors: ['This browser has no Web Audio support'] }),
    loaded: Promise.resolve(), settings: { ...DEFAULTS },
  };
}
