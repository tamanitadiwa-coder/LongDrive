// LongDrive — sound (Stage 2.6: soundtrack + mixer).
//
// Web Audio. Effects come from assets/audio (built by tools/build-sfx.py from
// CC0 recordings — see AUDIO_CREDITS.txt); the soundtrack streams from
// assets/music through js/core/music.js.
//
// Signal path (each channel has its own player-adjustable volume):
//
//   engine loops ─► engine filter ─► engine gain ─► ENGINE ─┐
//   wind, passes, lane, bumps ───────────────────► ROAD ───┤
//   near miss, crash, Ghost ─────────────────────► FX ─────┼─► pause ─┐
//   menu & progression sounds ───────────────────► MENU ───────────────┼─► SFX on/off ─┐
//   sound check ─────────────────────────────────────────────────────────┘             ├─► master (mute all) ─► limiter ─► speakers
//   soundtrack (music.js: mood ► duck) ──────────► MUSIC (on/off) ─────────────────────┘
//
// The soundtrack is deliberately NOT under the pause node or tied to a run:
// crashes, game over, restarts, menus, garage and settings only change how
// loud it sits (its "mood"), never restart or stop it.
//
// iPhone / Safari: audio may only start after the player touches the screen
// or presses a key. The context is created early (silent) and resumed inside
// the first real gesture (touchend / click / key) — and again after any
// interruption. LongDrive declares a "playback" audio session (iOS 17+), so it
// plays with the ring/silent switch on; on older iOS a silent <audio> started
// in the first tap does the same job.
// Volumes live in their own storage key and never touch the save data.

import { createMusic } from './music.js';

const SETTINGS_KEY = 'longdrive.audio';
const MUSIC_TRIM = 2.2; // music bus = slider^1.5 × this: at the default 30% the songs sit ~7 dB under the engine while driving (tests/test_soundtrack.py)

// Per-sound limits keep repeated events from stacking into noise.
//   max: voices of this sound at once · gap: minimum seconds between starts
//   steal: when full, cut the oldest voice instead of skipping the new one
const POLICY = {
  pass: { max: 2, gap: 0.11 },
  near: { max: 2, gap: 0.09, steal: true },
  lane: { max: 2, gap: 0.06, steal: true },
  energy: { max: 1, gap: 0.08, steal: true },
  crashCar: { max: 1, gap: 0.6 }, crashBody: { max: 1, gap: 0.6 }, crashMetal: { max: 1, gap: 0.6 }, crashPlate: { max: 1, gap: 0.6 }, crashGlass: { max: 1, gap: 0.6 },
  ghostOn: { max: 1, gap: 0.25 }, ghostRelease: { max: 1, gap: 0.25 },
  ghostOff: { max: 1, gap: 0.25 },
  ghostCharge: { max: 1, gap: 0.3, steal: true }, ghostFull: { max: 1, gap: 0.3, steal: true },
  uiNav: { max: 2, gap: 0.04, steal: true },
  uiSelect: { max: 2, gap: 0.05 }, uiBack: { max: 1, gap: 0.08 }, uiToggle: { max: 1, gap: 0.06 },
  uiStart: { max: 1, gap: 0.3 },
  engineStart: { max: 1, gap: 0.5, steal: true }, gameOver: { max: 1, gap: 1.0 }, unlock: { max: 1, gap: 1.0 }, record: { max: 1, gap: 1.0 },
};
const CHANNELS = ['music', 'engine', 'road', 'fx', 'ui'];

export function readAudioSettings(mix) {
  const d = { v: 2, ...mix, musicOn: true, sfxOn: true, muted: false };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return d;
    const clamp = (v, def) => (typeof v === 'number' && isFinite(v) ? Math.min(1, Math.max(0, v)) : def);
    if (raw.v !== 2) {
      // v1 (Stage 2.2–2.5: { sfx, music, muted }). The mix is new, so volumes
      // start at the new defaults, but the player's on/off choices survive:
      // music at 0 → music off, effects at 0 → effects off, mute stays.
      return { ...d, musicOn: !(raw.music === 0), sfxOn: !(raw.sfx === 0), muted: raw.muted === true, migratedFrom: 1 };
    }
    const out = { ...d };
    for (const c of CHANNELS) out[c] = clamp(raw[c], d[c]);
    out.musicOn = raw.musicOn !== false;
    out.sfxOn = raw.sfxOn !== false;
    out.muted = raw.muted === true;
    return out;
  } catch (_) {
    return d;
  }
}

export function createAudio({ version, base = 'assets/audio/', music: musicCfg, mix }) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const settings = readAudioSettings(mix);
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
  if (!AC) return Object.assign(a, noopApi(settings));
  if (settings.migratedFrom) { delete settings.migratedFrom; saveSettings(); }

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
    return Object.assign(a, noopApi(settings));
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
  const sfxGate = ctx.createGain();   // Sound effects ON/OFF
  sfxGate.connect(master);
  const musicBus = ctx.createGain();  // Music volume × ON/OFF
  musicBus.connect(master);
  const pauseGain = ctx.createGain(); // fades all game sound on pause
  pauseGain.connect(sfxGate);
  const bus = {
    engine: ctx.createGain(),
    road: ctx.createGain(),
    fx: ctx.createGain(),
    ui: ctx.createGain(),
  };
  bus.engine.connect(pauseGain);
  bus.road.connect(pauseGain);
  bus.fx.connect(pauseGain);
  bus.ui.connect(sfxGate);            // menus keep working while paused
  // engine: two layers → engine filter → engine gain → ENGINE
  const engFilter = ctx.createBiquadFilter();
  engFilter.type = 'lowpass';
  engFilter.frequency.value = 1400;
  engFilter.Q.value = 0.5;
  const engGain = ctx.createGain();
  engGain.gain.value = 0;
  engFilter.connect(engGain);
  engGain.connect(bus.engine);
  // traffic passing: a gentle low-pass so it reads as air, not a hiss
  const passFilter = ctx.createBiquadFilter();
  passFilter.type = 'lowpass';
  passFilter.frequency.value = 2600;
  passFilter.connect(bus.road);

  const curve = (v) => v * v; // perceptual: half the slider ≈ a quarter of the power
  function targets() {
    return {
      master: settings.muted ? 0 : 1,
      sfx: settings.sfxOn ? 1 : 0,
      music: settings.musicOn ? Math.pow(settings.music, 1.5) * MUSIC_TRIM : 0,
      engine: curve(settings.engine) * 1.5,
      road: curve(settings.road) * 1.6,
      fx: curve(settings.fx) * 1.4,
      ui: curve(settings.ui) * 1.8,
    };
  }
  function applyVolumes(ramp = 0.05) {
    const v = targets();
    const t = now();
    // cancel + anchor first, so a new value always wins over older ramps
    const set = (param, val) => {
      param.cancelScheduledValues(t);
      param.setValueAtTime(param.value, t);
      param.setTargetAtTime(val, t, ramp);
    };
    set(master.gain, v.master);
    set(sfxGate.gain, v.sfx);
    set(musicBus.gain, v.music);
    for (const k of Object.keys(bus)) set(bus[k].gain, v[k]);
  }
  {
    const v = targets();
    master.gain.value = v.master;
    sfxGate.gain.value = v.sfx;
    musicBus.gain.value = v.music;
    for (const k of Object.keys(bus)) bus[k].gain.value = v[k];
  }

  function saveSettings() {
    try {
      const { v, music, engine, road, fx, ui, musicOn, sfxOn, muted } = settings;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ v, music, engine, road, fx, ui, musicOn, sfxOn, muted }));
    } catch (_) {}
  }

  // ---- soundtrack (independent of the game: see music.js)
  const music = createMusic({ ctx, dest: musicBus, cfg: musicCfg, version, logError });
  music.state.on = settings.musicOn;
  a.musicPlayer = music;

  // ---- loading (in the background; the game never waits for sound)
  const buffers = {};
  let meta = {};
  const GROUPS = {};
  a.loaded = (async () => {
    const q = `?v=${version}`;
    const res = await fetch(`${base}audio.json${q}`);
    meta = (await res.json()).sounds;
    for (const [name, m] of Object.entries(meta)) {
      const g = m.group || name;
      if (g !== name) (GROUPS[g] = GROUPS[g] || []).push(name);
    }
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
    // The soundtrack starts on the first permitted interaction (and any song
    // the browser refused, e.g. after returning from the background, retries).
    if (!hiddenSuspended) music.kick();
  }
  for (const ev of ['touchend', 'click', 'keydown', 'pointerup', 'mouseup']) {
    window.addEventListener(ev, unlock, { capture: true, passive: true });
  }
  // Leaving the app: suspend everything (saves battery, nothing plays in the
  // background; the song pauses in place). Coming back resumes — iOS may
  // wait for the next touch.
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

  function playingNow() {
    const out = a.voices.filter((v) => !v.stopping).map((v) => v.name);
    if (eng.on) out.push('engine');
    if (ghostHum) out.push('ghost hum');
    const m = music.now();
    if (m.playing) out.push(`music: ${m.title}`);
    if (testLoops.length) out.push('test engine');
    return out;
  }

  // ---- sound check (diagnostics panel): plays even while the game is paused
  const testBus = ctx.createGain();
  testBus.connect(sfxGate);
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
    if (kind === 'near') return play('near', { bus: 'test', vary: 0, gain: 0.9 }) || playDirect('near');
    if (kind === 'ghost') {
      const ok = play('ghostOn', { bus: 'test', vary: 0 }) || playDirect('ghostOn1');
      play('ghostRelease', { bus: 'test', vary: 0, gain: 0.7 });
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
    if (kind === 'crash') { crashLayers('test'); return true; }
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
    const m = music.now();
    return {
      files: Object.keys(buffers).length,
      filesTotal: a.filesTotal || Object.keys(meta).length || 0,
      context: ctx.state,
      unlocked: a.unlocked,
      session: sessionType,
      muted: settings.muted,
      sfxOn: settings.sfxOn,
      musicOn: settings.musicOn,
      mix: Object.fromEntries(CHANNELS.map((c) => [c, settings[c]])),
      music: m,
      playing: playingNow(),
      lastTest,
      errors: errors.slice(),
      sampleRate: ctx.sampleRate,
    };
  }

  // ---- one-shots
  const lastStart = {};
  // Variations: pick at random, but never the same file twice in a row.
  const lastPick = {};
  function pick(name) {
    const g = GROUPS[name];
    if (!g) return name;
    let n = g[(Math.random() * g.length) | 0];
    if (g.length > 1 && n === lastPick[name]) n = g[(g.indexOf(n) + 1 + ((Math.random() * (g.length - 1)) | 0)) % g.length];
    lastPick[name] = n;
    return n;
  }
  function destFor(opts, name) {
    if (opts.bus === 'test') return testBus;
    if (opts.dest) return opts.dest;
    const m = meta[(GROUPS[name] || [name])[0]];
    return bus[(m && m.channel) || 'fx'] || bus.fx;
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
    const t = now() + (opts.delay || 0);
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
    g.connect(destFor(opts, name));
    const v = { name, src, gain: g, t };
    a.voices.push(v);
    src.onended = () => {
      const i = a.voices.indexOf(v);
      if (i >= 0) a.voices.splice(i, 1);
      try { g.disconnect(); } catch (_) {}
    };
    src.start(t);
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
      if (keepUi && (v.name.startsWith('ui') || v.name === 'gameOver' || v.name === 'unlock' || v.name === 'record')) continue;
      stopVoice(v, fade);
    }
  }
  /** A crash is several real impacts at once, each picked from its own set. */
  function crashLayers(busName) {
    const o = busName === 'test' ? { bus: 'test' } : {};
    // a real car crash recording carries it; the Kenney layers add variety on top
    play('crashCar', { ...o, vary: 0.04, gain: 1 });
    play('crashBody', { ...o, vary: 0.04, gain: 0.5 });
    play('crashMetal', { ...o, vary: 0.05, gain: 0.55, pan: (Math.random() - 0.5) * 0.3 });
    play('crashPlate', { ...o, vary: 0.05, gain: 0.35, delay: 0.035 });
    play('crashGlass', { ...o, vary: 0.04, gain: 0.35, delay: 0.06, pan: (Math.random() - 0.5) * 0.5 });
  }

  // ---- loops (engine, wind, ghost hum)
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
  // Wind (ROAD channel) rises with speed² so it takes over at the top end.
  const eng = { on: false, low: null, high: null, wind: null, rate: 0, load: 0, smooth: 0, lastT: 0, winding: false };
  const SPEED_LO = 20, SPEED_HI = 58;
  function engineStart() {
    if (!a.ready || !a.unlocked) return;
    if (eng.on) engineStop(0.02);
    eng.low = loopSource('engineLow', engFilter, 0);
    eng.high = loopSource('engineHigh', engFilter, 0);
    eng.wind = loopSource('wind', bus.road, 0);
    eng.on = !!eng.low;
    eng.winding = false;
    eng.smooth = 0;
    const t = now();
    engGain.gain.cancelScheduledValues(t);
    engGain.gain.setValueAtTime(0, t);
    engGain.gain.linearRampToValueAtTime(0.62, t + 0.8); // under the start rev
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
    if (!eng.on && runActive && a.ready && a.unlocked) {
      // sound became available after the run began (first tap unlocks audio,
      // or the files finished loading): start the engine with its rev
      engineStart();
      if (eng.on) play('engineStart', { vary: 0.02, gain: 0.75 });
    }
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
    // Real recordings: pitch moves less than the old synthetic loops did,
    // or a cabin drone turns into a whine. The race-engine layer is already
    // high, so it bends least.
    const rate = 0.74 + 0.5 * u + 0.05 * Math.max(0, load);
    const rateHigh = 0.8 + 0.34 * u + 0.05 * Math.max(0, load);
    eng.rate = rate;
    eng.u = u;
    const tc = 0.12;
    eng.low.src.playbackRate.setTargetAtTime(rate, t, tc);
    if (eng.high) eng.high.src.playbackRate.setTargetAtTime(rateHigh, t, tc);
    eng.low.g.gain.setTargetAtTime(0.62 * (1 - 0.45 * u) * (1 + 0.25 * Math.max(0, load)), t, tc);
    if (eng.high) eng.high.g.gain.setTargetAtTime((0.10 + 0.34 * u) * (1 + 0.5 * Math.max(0, load)) * (1 + 0.3 * Math.min(0, load)), t, tc);
    if (eng.wind) {
      eng.wind.g.gain.setTargetAtTime(0.06 + 0.4 * u * u, t, 0.2);
      eng.wind.src.playbackRate.setTargetAtTime(0.85 + 0.35 * u, t, 0.2);
    }
    const cutoff = (ghostActive ? 650 : 1100 + 2600 * u) * (1 + 0.45 * load);
    engFilter.frequency.setTargetAtTime(Math.max(300, cutoff), t, 0.08);
  }
  /** Crash: the engine winds down and fades instead of cutting out. */
  function engineWindDown() {
    if (!eng.on) return;
    eng.winding = true;
    const t = now();
    for (const l of [eng.low, eng.high]) {
      if (!l) continue;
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
    ghostHum = loopSource('ghostLoop', bus.fx, 0);
    if (ghostHum) ghostHum.g.gain.setTargetAtTime(0.42, now() + 0.15, 0.12);
  }
  function ghostStop(fade = 0.25) {
    stopLoop(ghostHum, fade);
    ghostHum = null;
  }

  // ---- game-facing API
  const setVol = (ch) => (v) => { settings[ch] = Math.min(1, Math.max(0, +v || 0)); applyVolumes(); saveSettings(); };
  Object.assign(a, {
    unlock,
    play,
    test,
    diagnostics,
    channels: CHANNELS,
    setVolume(ch, v) { if (CHANNELS.includes(ch)) setVol(ch)(v); },
    setMusicOn(on) { settings.musicOn = !!on; applyVolumes(0.08); saveSettings(); music.setOn(settings.musicOn); },
    setSfxOn(on) {
      settings.sfxOn = !!on; applyVolumes(0.05); saveSettings();
      if (!settings.sfxOn) { stopOneShots(0.05, false); }
    },
    setMuted(m) { settings.muted = !!m; applyVolumes(0.03); saveSettings(); },
    /** Settings were restored from the save history: apply them now. */
    reloadSettings() {
      const fresh = readAudioSettings(mix);
      delete fresh.migratedFrom;
      Object.assign(settings, fresh);
      applyVolumes(0.05);
      if (music.state.on !== settings.musicOn) music.setOn(settings.musicOn);
    },
    toggleMute() { a.setMuted(!settings.muted); return settings.muted; },
    // Back-compat for older callers/tests.
    setSfx(v) { for (const c of ['engine', 'road', 'fx', 'ui']) settings[c] = Math.min(1, Math.max(0, +v || 0)); applyVolumes(); saveSettings(); },
    setMusic(v) { setVol('music')(v); },
    /**
     * Right after the game has loaded: try ONCE to start the soundtrack
     * without a tap (fading in from silence). Browsers that require a tap
     * refuse; then the first tap starts it. Never retried in a loop.
     */
    async autostart() {
      if (!settings.musicOn || music.autoTried) return false;
      let running = ctx.state === 'running';
      if (!running) {
        try { await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 350))]); } catch (_) {}
        running = ctx.state === 'running';
      }
      const ok = await music.autostart(running);
      if (ok) markRunning();
      return ok;
    },
    music: {
      start: () => music.kick(),
      skip: () => { const ok = music.skip(); if (ok) play('uiSkip', { vary: 0 }); return ok; },
      now: () => music.now(),
      mood: (m) => music.setMood(m),
      duck: (l, s) => music.duck(l, s),
      debug: () => music.debug(),
      tracks: music.tracks,
    },

    /** A run begins (also used after restart). The song carries on. */
    runStart() {
      runActive = true;
      stopOneShots(0.03);
      ghostStop(0.03);
      setPause(false, 0.05);
      engineStart();
      // one real rev as the car pulls away; the loops fade in under it
      if (eng.on) play('engineStart', { vary: 0.02, gain: 0.75 });
      music.setMood('drive');
    },
    engine: engineUpdate,
    crash() {
      runActive = false;
      ghostStop(0.1);
      engineWindDown();
      crashLayers();
      music.duck(0.55, 1.6); // the crash cuts through, then the song comes back
    },
    gameOver(extra = {}) {
      music.setMood('menu');
      play('gameOver', { vary: 0 });
      // one reward sting for a new car or a new best (never both at once)
      if (extra.newCar || extra.newBest) play('record', { vary: 0, delay: extra.newCar ? 0.7 : 0.55 });
      else if (extra.newPaint) play('unlock', { vary: 0, delay: 0.6 });
    },
    pause() { setPause(true); music.setMood('pause'); play('uiPause', { vary: 0 }); },
    resume() { setPause(false); music.setMood('drive'); play('uiResume', { vary: 0 }); },
    /** Leaving a run without a crash (restart from pause, back to menu). */
    stopRun() { runActive = false; stopOneShots(0.05); ghostStop(0.05); engineStop(0.15); setPause(false, 0.05); music.setMood('menu'); },
    /** Menus / garage / settings: the song sits forward. */
    menuMood() { music.setMood('menu'); },
    ghost(evt, energy) {
      if (evt === 'start') { play('ghostOn', { vary: 0.01 }); play('ghostRelease', { vary: 0.02, gain: 0.75, delay: 0.04 }); ghostStart(); }
      else if (evt === 'end') { ghostStop(0.3); play('ghostOff', { vary: 0.01 }); }
      else if (evt === 'charge') play('ghostCharge', { vary: 0 });
      else if (evt === 'full') play('ghostFull', { gain: 0.7, vary: 0 });
      else if (evt === 'energy') play('energy', { vary: 0, gain: 0.6, rate: 1 + 0.12 * Math.max(0, (energy || 1) - 1) });
    },
    nearMiss(combo, side) {
      play('near', { gain: 0.9, pan: side * 0.55, rate: 1.05 + Math.min(combo, 8) * 0.015 });
    },
    /** A car passes the player. dLat: metres sideways (+ = right), rel: closing speed m/s. */
    pass(dLat, rel) {
      const ad = Math.abs(dLat);
      if (ad > 6.5) return;
      const k = Math.max(0, 1 - ad / 7.5);
      const loud = Math.min(1, Math.max(0.25, rel / 30));
      play('pass', { gain: 0.55 * k * k * loud, pan: Math.sign(dLat) * Math.min(0.8, ad / 6), rate: 0.8 + 0.2 * loud, dest: passFilter });
    },
    /** Lane change (moved) or a nudge against the road edge (not moved). */
    steer(dir, moved) {
      const fast = eng.u || 0;
      if (moved) play('lane', { gain: 0.35 + 0.25 * fast, pan: dir * 0.35, rate: 1.05 + 0.15 * fast });
      else play('lane', { gain: 0.8, pan: dir * 0.7, rate: 0.75, vary: 0.02 });
    },
    /** Menu sounds: nav | select | back | toggle | open | close | start | skip | unlock | record. */
    ui(kind = 'select') {
      const map = { tap: 'uiSelect', select: 'uiSelect', nav: 'uiNav', back: 'uiBack', toggle: 'uiToggle', open: 'uiOpen', close: 'uiClose', start: 'uiStart', skip: 'uiSkip', unlock: 'unlock', record: 'record' };
      play(map[kind] || 'uiSelect', { vary: kind === 'nav' ? 0.03 : 0.01 });
    },

    /** Test/diagnostic meter on the final output (peak + RMS every 40 ms). */
    meter(node) {
      const an = ctx.createAnalyser();
      an.fftSize = 2048;
      const from = node === 'music' ? musicBus : node === 'sfx' ? sfxGate : limiter;
      from.connect(an);
      const buf = new Float32Array(an.fftSize);
      const m = { peak: 0, rms: [] };
      const id = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let pk = 0, sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > pk) pk = v; sum += v * v; }
        if (pk > m.peak) m.peak = pk;
        m.rms.push(Math.sqrt(sum / buf.length));
      }, 40);
      m.stop = () => { clearInterval(id); try { from.disconnect(an); } catch (_) {} return { peak: m.peak, rms: m.rms }; };
      return m;
    },

    debugState() {
      const md = music.debug();
      return {
        ctx: ctx.state, unlocked: a.unlocked, ready: a.ready, buffers: Object.keys(buffers).length,
        voices: a.voices.filter((v) => !v.stopping).length, voiceNames: a.voices.filter((v) => !v.stopping).map((v) => v.name),
        engineOn: eng.on, engineRate: +eng.rate.toFixed(3), engineLoad: +eng.load.toFixed(3),
        engineGain: +engGain.gain.value.toFixed(3), pauseGain: +pauseGain.gain.value.toFixed(3),
        ghostHum: !!ghostHum, music: md.playing, musicTrack: md.id, session: sessionType, errors: errors.slice(),
        musicMood: md.mood, musicDuck: md.duck,
        master: +master.gain.value.toFixed(3), sfxGate: +sfxGate.gain.value.toFixed(3), musicBus: +musicBus.gain.value.toFixed(3),
        bus: Object.fromEntries(Object.entries(bus).map(([k, n]) => [k, +n.gain.value.toFixed(3)])),
        // what each channel is set to (a node with nothing playing through it
        // may not report its new value until sound flows again)
        busTarget: Object.fromEntries(Object.entries(targets()).map(([k, v]) => [k, +v.toFixed(3)])),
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

function noopApi(settings) {
  const f = () => {};
  return {
    unlock: f, play: () => false, setSfx: f, setMusic: f, setMuted: f, reloadSettings: f, toggleMute: () => false,
    setVolume: f, setMusicOn: f, setSfxOn: f, channels: CHANNELS, menuMood: f, steer: f,
    music: { start: f, skip: () => false, now: () => ({ on: false, title: '', next: '', pos: 0, dur: 0, playing: false, blocked: 'no Web Audio' }), mood: f, duck: f, debug: () => ({}), tracks: [] },
    runStart: f, engine: f, crash: f, gameOver: f, pause: f, resume: f,
    stopRun: f, ghost: f, nearMiss: f, pass: f, ui: f, debugState: () => ({ ctx: 'unsupported' }),
    test: async () => false,
    diagnostics: () => ({ files: 0, filesTotal: 0, context: 'unsupported (no Web Audio)', unlocked: false, session: 'unsupported', muted: false, sfxOn: false, musicOn: false, mix: {}, music: { title: '' }, playing: [], lastTest: '', errors: ['This browser has no Web Audio support'] }),
    loaded: Promise.resolve(), settings,
  };
}
