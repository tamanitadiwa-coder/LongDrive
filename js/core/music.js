// LongDrive — soundtrack player.
//
// ONE player for the whole session. It belongs to the app, not to a run or a
// screen, so menus, the garage, settings, run start, crashes, game over and
// restarts never touch the song: they only change how loud it sits (mood).
// It stops only when the player turns music off, the app goes to the
// background (it pauses and continues from the same spot on return), or the
// browser refuses to play.
//
// Streaming: each song is an <audio> element (only the song that is playing,
// plus the next one shortly before it is due, is downloaded — never the whole
// soundtrack up front). Two elements take turns so one song can crossfade
// into the next; at any other moment at most one is playing.
//
// Levels go through Web Audio (MediaElementSource → gain) because iOS ignores
// <audio>.volume. Without Web Audio the elements' own volume is used.
//
// Rotation: a shuffle bag. All songs play once (in random order) before any
// repeats, a song never follows itself (also across bags and across app
// launches), and the bag position + last song are saved, so the next launch
// opens with a different song than the last one heard.

const STORE_KEY = 'longdrive.music';

function readStore(ids) {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return { bag: [], last: null, plays: 0 };
    const bag = Array.isArray(raw.bag) ? raw.bag.filter((id, i, a) => ids.includes(id) && a.indexOf(id) === i) : [];
    return { bag, last: ids.includes(raw.last) ? raw.last : null, plays: +raw.plays || 0 };
  } catch (_) {
    return { bag: [], last: null, plays: 0 };
  }
}

export function createMusic({ ctx, dest, cfg, version, logError = () => {} }) {
  const tracks = cfg.tracks.slice();
  const ids = tracks.map((t) => t.id);
  const byId = Object.fromEntries(tracks.map((t) => [t.id, t]));
  const store = readStore(ids);
  const XF = cfg.crossfadeSec;
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (_) {} };

  // ---- rotation ------------------------------------------------------------
  function refill() {
    const b = ids.slice();
    for (let i = b.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      [b[i], b[j]] = [b[j], b[i]];
    }
    // never the same song twice in a row, also across the bag boundary
    if (b.length > 1 && b[0] === store.last) [b[0], b[1]] = [b[1], b[0]];
    return b;
  }
  function peekNext() {
    if (!store.bag.length) store.bag = refill();
    if (store.bag.length > 1 && store.bag[0] === store.last) {
      // a saved bag can start with the last song (e.g. edited storage): rotate it
      store.bag.push(store.bag.shift());
    }
    return store.bag[0];
  }
  function takeNext(persist = true) {
    const id = peekNext();
    store.bag.shift();
    store.last = id;
    store.plays++;
    if (persist) save();
    return id;
  }

  // ---- players -------------------------------------------------------------
  const moodGain = ctx ? ctx.createGain() : null;
  const duckGain = ctx ? ctx.createGain() : null;
  if (ctx) { moodGain.connect(duckGain); duckGain.connect(dest); }
  let moodLevel = cfg.moods.menu;
  if (moodGain) moodGain.gain.value = moodLevel;

  const players = [0, 1].map((i) => {
    const el = new Audio();
    el.preload = 'none';
    el.setAttribute('playsinline', '');
    el.crossOrigin = 'anonymous';
    const p = { i, el, gain: null, id: null, wired: false };
    el.addEventListener('ended', () => { if (p === cur() && !crossing) advance(0.05, 'ended'); });
    el.addEventListener('error', () => {
      if (!p.id) return;
      logError(`music ${p.id}`, new Error(el.error ? `media error ${el.error.code}` : 'load failed'));
      p.failed = true;
      if (p === cur()) {
        failures++;
        if (failures < tracks.length) setTimeout(() => { if (state.on && p === cur()) advance(0.3, 'error'); }, 600);
        else { state.blocked = 'unavailable (offline?)'; failures = 0; }
      }
    });
    el.addEventListener('playing', () => { if (p === cur()) { failures = 0; state.blocked = ''; } });
    return p;
  });
  function wire(p) {
    if (p.wired || !ctx) return;
    p.wired = true;
    try {
      const src = ctx.createMediaElementSource(p.el);
      p.gain = ctx.createGain();
      p.gain.gain.value = 0;
      src.connect(p.gain);
      p.gain.connect(moodGain);
    } catch (e) {
      logError('music routing', e);
      p.gain = null; // fall back to element volume
    }
  }
  let curIdx = 0;
  const cur = () => players[curIdx];
  const other = () => players[1 - curIdx];
  let crossing = false;
  let failures = 0;
  let primed = false;
  let autoTried = false;
  let undoTake = null; // rotation before the last startFresh (undone if autoplay was refused)
  const state = { on: true, started: false, blocked: '', skips: 0, crossfades: 0, startedTracks: [] };

  const url = (id) => `${cfg.base}${byId[id].file}?v=${cfg.rev || version}`;
  function load(p, id) {
    if (p.id === id && p.el.src) return;
    p.id = id;
    p.failed = false;
    p.el.preload = 'auto';
    p.el.src = url(id);
    try { p.el.load(); } catch (_) {}
  }
  const t = () => (ctx ? ctx.currentTime : 0);
  function setLevel(p, v, sec) {
    if (p.gain) {
      const g = p.gain.gain;
      g.cancelScheduledValues(t());
      g.setValueAtTime(g.value, t());
      g.linearRampToValueAtTime(v, t() + Math.max(0.01, sec));
    } else {
      // no Web Audio: step the element volume
      const from = p.el.volume, start = performance.now();
      clearInterval(p.vt);
      p.vt = setInterval(() => {
        const k = Math.min(1, (performance.now() - start) / (sec * 1000 || 1));
        p.el.volume = Math.max(0, Math.min(1, (from + (v - from) * k) * (ctx ? 1 : moodLevel)));
        if (k >= 1) clearInterval(p.vt);
      }, 40);
    }
  }
  function playEl(p, quiet = false) {
    const pr = p.el.play();
    if (pr && pr.catch) {
      return pr.then(() => true, (e) => {
        if (e && e.name === 'AbortError') return false; // replaced by a newer load
        if (quiet) return false;
        state.blocked = e && e.name === 'NotAllowedError' ? 'waiting for a tap' : 'could not play';
        logError('music play', e);
        return false;
      });
    }
    return Promise.resolve(true);
  }

  /** Begin the next song (first start, or after music was switched back on with nothing loaded). */
  function startFresh(fade = cfg.fadeInSec || 3, quiet = false) {
    const p = cur();
    wire(p);
    undoTake = { bag: store.bag.slice(), last: store.last, plays: store.plays };
    // an autoplay attempt is only remembered once the song really plays
    const id = takeNext(!quiet);
    load(p, id);
    if (p.gain) p.gain.gain.value = 0; else p.el.volume = 0;
    const pr = playEl(p, quiet);
    setLevel(p, 1, fade);
    state.started = true;
    state.startedTracks.push(id);
    if (state.startedTracks.length > 30) state.startedTracks.shift();
    return pr;
  }

  /** Crossfade from the current song into the next one in the bag. */
  function advance(fade = XF, why = 'crossfade') {
    if (!state.on) return;
    const from = cur();
    const to = other();
    wire(to);
    const id = takeNext();
    load(to, id);
    try { to.el.currentTime = 0; } catch (_) {}
    if (to.gain) to.gain.gain.value = 0; else to.el.volume = 0;
    playEl(to);
    crossing = true;
    setLevel(to, 1, fade * 0.7);
    setLevel(from, 0, fade);
    curIdx = to.i;
    state.startedTracks.push(id);
    if (state.startedTracks.length > 30) state.startedTracks.shift();
    if (why === 'crossfade') state.crossfades++;
    clearTimeout(advance.timer);
    advance.timer = setTimeout(() => {
      from.el.pause();
      crossing = false;
    }, fade * 1000 + 120);
  }

  // Watch the clock: preload the next song ~25 s before the end, start the
  // crossfade XF seconds before the end. (Timers keep this independent of
  // the game loop and of every screen.)
  setInterval(() => {
    if (!state.on || crossing || document.hidden) return;
    const p = cur();
    const d = p.el.duration;
    if (!p.id || !isFinite(d) || d <= 0 || p.el.paused) return;
    const left = d - p.el.currentTime;
    const nxt = other();
    if (left < 25 && nxt.id !== peekNext()) { wire(nxt); load(nxt, peekNext()); nxt.el.pause(); }
    if (left <= XF + 0.05) advance(XF, 'crossfade');
  }, 200);

  // ---- app lifecycle ---------------------------------------------------------
  let resumeOnShow = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resumeOnShow = state.on && state.started && !cur().el.paused;
      for (const p of players) p.el.pause();
      if (crossing) { clearTimeout(advance.timer); crossing = false; other().el.pause(); if (other().gain) other().gain.gain.value = 0; setLevel(cur(), 1, 0.01); }
    } else if (resumeOnShow) {
      resumeOnShow = false;
      playEl(cur()); // iOS may refuse until the next tap: kick() retries then
    }
  });
  window.addEventListener('pagehide', () => { for (const p of players) p.el.pause(); });

  return {
    tracks,
    state,
    /**
     * Inside the first user gesture: unlock both elements (iOS lets an
     * element play later only if it was started inside a gesture) and start
     * the soundtrack if music is on.
     */
    prime() {
      if (!primed) {
        primed = true;
        for (const p of players) wire(p);
        const spare = other();
        spare.el.src = cfg.silence;
        const pr = spare.el.play();
        if (pr && pr.then) pr.then(() => { if (spare.el.src.includes('silence')) spare.el.pause(); }, () => {});
      }
      if (state.on && !state.started) startFresh();
    },
    /**
     * Once, right after loading: start the soundtrack WITHOUT a gesture, if
     * the browser allows it (installed apps, sites the player uses often).
     * `ctxRunning` = the audio engine is really running (otherwise the song
     * would play silently). If refused it is NOT retried; the first tap starts
     * it instead, and the song it would have used stays first in line.
     */
    autostart(ctxRunning) {
      if (autoTried || state.started || !state.on) return Promise.resolve(false);
      autoTried = true;
      if (!ctxRunning) return Promise.resolve(false);
      const p = cur();
      const pr = startFresh(cfg.fadeInSec || 3, true);
      const mark = state.startedTracks.length;
      const giveUp = () => {
        // Only undo if nothing has happened since: a tap or a skip in the
        // meantime owns the player now (a late "aborted" must not rewind it).
        if (primed || state.startedTracks.length !== mark || p !== cur()) return false;
        p.el.pause();
        if (p.gain) p.gain.gain.value = 0;
        state.started = false;
        state.blocked = '';
        state.startedTracks.pop();
        if (undoTake) Object.assign(store, undoTake); // nothing was saved, so nothing to undo on disk
        return false;
      };
      return pr.then((ok) => {
        if (!ok) return giveUp();
        state.autostarted = true;
        save(); // the song really started: now the rotation moves on
        return true;
      });
    },
    get autoTried() { return autoTried; },
    /** A later gesture: retry anything the browser refused earlier. */
    kick() {
      if (!primed) return this.prime();
      if (state.on && state.started && cur().el.paused && !document.hidden) playEl(cur());
    },
    setOn(on) {
      state.on = !!on;
      if (!state.on) {
        clearTimeout(advance.timer);
        crossing = false;
        for (const p of players) { setLevel(p, 0, 0.35); }
        setTimeout(() => { if (!state.on) for (const p of players) p.el.pause(); }, 400);
      } else if (primed) {
        const p = cur();
        if (state.started && p.id && !p.failed) { playEl(p); setLevel(p, 1, 0.8); } else startFresh();
      }
    },
    skip() {
      state.skips++;
      if (!state.on) return false;
      if (!state.started) { startFresh(0.6); return true; }
      advance(cfg.skipFadeSec, 'skip');
      return true;
    },
    /** 'menu' | 'drive' | 'pause' — a slow level change, never a restart. */
    setMood(m) {
      const v = cfg.moods[m];
      if (v === undefined || !moodGain) return;
      moodLevel = v;
      moodGain.gain.setTargetAtTime(v, t(), m === 'menu' ? 0.9 : 0.3);
    },
    /** Dip under a big moment (a crash), then come back. */
    duck(level, sec) {
      if (!duckGain) return;
      const g = duckGain.gain;
      g.cancelScheduledValues(t());
      g.setTargetAtTime(level, t(), 0.06);
      if (sec) g.setTargetAtTime(1, t() + sec, 0.7);
    },
    /** For the player UI. */
    now() {
      const p = cur();
      const tr = p.id ? byId[p.id] : null;
      return {
        on: state.on,
        id: p.id,
        title: tr ? tr.title : '',
        next: byId[peekNext()].title,
        nextId: peekNext(),
        pos: p.el.currentTime || 0,
        dur: isFinite(p.el.duration) ? p.el.duration : (tr ? tr.sec : 0),
        playing: !!p.id && !p.el.paused,
        blocked: state.blocked,
      };
    },
    debug() {
      return {
        ...this.now(),
        store: JSON.parse(JSON.stringify(store)),
        crossing,
        elementsPlaying: players.filter((p) => !p.el.paused && p.el.src && !p.el.src.includes('silence')).length,
        players: players.map((p) => ({ id: p.id, paused: p.el.paused, t: +(p.el.currentTime || 0).toFixed(2), gain: p.gain ? +p.gain.gain.value.toFixed(3) : p.el.volume })),
        mood: moodGain ? +moodGain.gain.value.toFixed(3) : moodLevel,
        duck: duckGain ? +duckGain.gain.value.toFixed(3) : 1,
        started: state.started, startedTracks: state.startedTracks.slice(), crossfades: state.crossfades, skips: state.skips,
      };
    },
    /** Tests only: jump close to the end of the current song. */
    _seekToEnd(sec = 4) {
      const p = cur();
      if (isFinite(p.el.duration)) p.el.currentTime = Math.max(0, p.el.duration - sec);
    },
  };
}
