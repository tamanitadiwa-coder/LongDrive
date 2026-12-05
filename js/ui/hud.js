// LongDrive — HUD and screens (HTML over the canvas).
//
// Layout follows the reference: pause button top-left, score + best
// top-right, combo panel on the left, "+points" pop-ups beside the car,
// swipe hint at the bottom. Start, pause and game-over screens are kept
// minimal. Text is only rewritten when its value changes.

const fmt = (n) => Math.floor(n).toLocaleString('en-US');

// GHOST glyph: an arrow with two fading echoes (original)
const GHOST_SVG = `
<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor">
<path d="M12 2.5 19 9.5h-4.2L12 6.7 9.2 9.5H5z"/>
<path d="M12 9 19 16h-4.2L12 13.2 9.2 16H5z" opacity=".55"/>
<path d="M12 15.5 19 22.5h-4.2L12 19.7 9.2 22.5H5z" opacity=".25"/></g></svg>`;

// Original controller glyph (generic, unbranded)
const PAD_SVG = `
<svg viewBox="0 0 40 26" aria-hidden="true"><path fill="currentColor" d="M10 2h20c5 0 8 4 9 10l1 7c.4 3-2.6 5.5-5.3 3.8L29 19H11l-5.7 3.8C2.6 24.5-.4 22 0 19l1-7C2 6 5 2 10 2Zm-1 6v3H6v3h3v3h3v-3h3v-3h-3V8H9Zm20 0.5a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Zm-4 3.6a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Z"/></svg>`;

const HINT_SVG = `
<svg class="hint-art" viewBox="0 0 220 64" aria-hidden="true">
  <g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 30 H78"/><path d="M20 18 L8 30 L20 42"/>
    <path d="M142 30 H212"/><path d="M200 18 L212 30 L200 42"/>
    <path d="M104 38 V14 a5 5 0 0 1 10 0 V31 M114 27 a5 5 0 0 1 10 0 V33 M124 30 a5 5 0 0 1 9 1 V44
             c0 9 -6 17 -16 17 h-4 c-6 0 -10 -3 -13 -8 l-8 -13 a4.5 4.5 0 0 1 7.5 -5 l4.5 5.5"/>
  </g>
</svg>`;

// Speaker glyph (original)
const SOUND_SVG = `
<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 9h3.6L12.5 4.8v14.4L7.6 15H4z"/>
<g class="waves" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M15.6 9.2a4 4 0 0 1 0 5.6"/><path d="M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/></g>
<path class="cross" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" d="M15.5 9.5l5 5m0-5l-5 5"/></svg>`;

export function createHud(root, handlers) {
  root.innerHTML = `
    <button class="hud-btn" id="hud-pause" type="button" aria-label="Pause"><i></i><i></i></button>
    <div class="hud-panel" id="hud-score" aria-live="off">
      <div class="score" id="hud-score-val">0</div>
      <div class="best"><b>BEST</b> <span id="hud-best-val">0</span></div>
    </div>
    <div class="hud-panel" id="hud-combo" aria-hidden="true">
      <div class="mult" id="hud-combo-val">x2</div>
      <div class="label">COMBO</div>
      <div class="chev"><i></i><i></i><i></i></div>
    </div>
    <div id="hud-popups"><div class="popup"></div><div class="popup"></div><div class="popup"></div><div class="popup"></div></div>
    <div id="hud-hint">${HINT_SVG}<p id="hint-text">SWIPE LEFT OR RIGHT</p></div>
    <div id="hud-pad" aria-hidden="true">${PAD_SVG}</div>
    <div id="hud-ghost-wrap">
      <button class="ghost-btn" id="hud-ghost" type="button" tabindex="-1" aria-label="Ghost">
        <svg class="ring" viewBox="0 0 64 64" aria-hidden="true"><circle class="track" cx="32" cy="32" r="29"/><circle class="arc" id="ghost-arc" cx="32" cy="32" r="29"/></svg>
        <span class="glyph">${GHOST_SVG}</span>
      </button>
      <div class="ghost-energy" id="ghost-energy" aria-hidden="true"><i></i><i></i><i></i></div>
      <p class="ghost-label"><span class="nm">GHOST</span> <b id="ghost-left">0</b><span class="mx" id="ghost-max">/1</span></p>
    </div>
    <div id="hud-toast" role="status" aria-live="polite"></div>
    <button class="hud-btn sound-btn" id="hud-sound" type="button" aria-label="Sound settings">${SOUND_SVG}</button>

    <section class="screen" id="scr-start">
      <h1 class="wordmark">Long<span>Drive</span></h1>
      <p class="cta" id="start-cta">Loading…</p>
      <p class="career" id="start-career"></p>
      <p class="driver-line" id="driver-line"></p>
      <nav class="menu" aria-label="Main menu">
        <button class="btn primary" id="menu-play" type="button">Play</button>
        <button class="btn ghost" id="menu-garage" type="button">Garage</button>
        <button class="btn ghost" id="menu-records" type="button">Records</button>
        <button class="btn ghost" id="menu-board" type="button" hidden>Ranking</button>
        <button class="btn ghost" id="menu-settings" type="button">Settings</button>
      </nav>
      <div class="np-chip" data-np><span class="np-note" aria-hidden="true">♪</span><span class="np-chip-title">—</span><button class="np-chip-skip" type="button" data-np-skip aria-label="Next song">›</button></div>
    </section>

    <section class="screen dim" id="scr-pause">
      <p class="eyebrow">PAUSED</p>
      <button class="btn primary" id="btn-resume" type="button">Resume</button>
      <button class="btn ghost" id="btn-restart-pause" type="button">Restart</button>
      <button class="btn ghost small" id="btn-sound-pause" type="button">Sound</button>
      <button class="btn ghost small" id="btn-menu-pause" type="button">Back to Menu</button>
      <div class="np-chip" data-np><span class="np-note" aria-hidden="true">♪</span><span class="np-chip-title">—</span><button class="np-chip-skip" type="button" data-np-skip aria-label="Next song">›</button></div>
      <p class="pad-hint">✕ / A or MENU to resume · D-pad to choose</p>
      <p class="credit">LongDrive · TAMANY.TECH</p>
    </section>

    <section class="screen dim" id="scr-over">
      <p class="eyebrow lime">CRASHED</p>
      <div class="final" id="over-score">0</div>
      <p class="tag" id="over-new">NEW BEST</p>
      <dl class="stats">
        <div><dt>BEST</dt><dd id="over-best">0</dd></div>
        <div><dt>NEAR MISSES</dt><dd id="over-near">0</dd></div>
        <div><dt>TOP COMBO</dt><dd id="over-combo">—</dd></div>
      </dl>
      <div class="over-rank" id="over-rank" hidden>
        <p class="or-dist" id="or-dist"></p>
        <p class="or-global" id="or-global" aria-live="polite"></p>
      </div>
      <p class="unlock" id="over-unlock"></p>
      <p class="career" id="over-career"></p>
      <p class="save-line" id="over-save" aria-live="polite"></p>
      <button class="btn primary" id="btn-restart" type="button">Restart</button>
      <button class="btn ghost small" id="btn-menu-over" type="button">Menu</button>
      <p class="pad-hint">Press ✕ / A to restart</p>
    </section>

    <section class="screen dim" id="scr-confirm" data-ui role="alertdialog" aria-labelledby="cf-title">
      <p class="cf-title" id="cf-title">Leave this run?</p>
      <p class="cf-text" id="cf-text"></p>
      <button class="btn primary" id="cf-no" type="button">Stay</button>
      <button class="btn ghost" id="cf-yes" type="button">Leave</button>
    </section>

    <section class="screen dim" id="scr-records" data-ui data-scroll aria-label="Records">
      <div class="scr-head"><button class="top-back" type="button" data-back aria-label="Back">‹ Back</button><p class="eyebrow">RECORDS</p></div>
      <div class="rec-list" id="rec-list"></div>
      <p class="rec-note" id="rec-note">Your records on this device.</p>
    </section>

    <section class="screen dim" id="scr-board" data-ui data-scroll aria-label="World ranking">
      <div class="scr-head"><button class="top-back" type="button" data-back aria-label="Back">‹ Back</button><p class="eyebrow">WORLD RANKING</p>
        <button class="top-back lb-refresh" id="lb-refresh" type="button" aria-label="Refresh">↻ Refresh</button></div>
      <p class="lb-sub" id="lb-sub">Longest single run</p>
      <div class="lb-me" id="lb-me" hidden>
        <p class="lb-me-text" id="lb-me-text"></p>
        <button class="btn ghost small" id="lb-find" type="button" hidden>Show my position</button>
      </div>
      <p class="lb-state" id="lb-state" role="status"></p>
      <ol class="lb-list" id="lb-list" aria-label="Top 100"></ol>
      <ol class="lb-list lb-around" id="lb-around" aria-label="Around you" hidden></ol>
    </section>

    <section class="screen dim" id="scr-sound" data-ui data-scroll aria-label="Settings">
      <div class="scr-head"><button class="top-back" type="button" id="snd-back" data-back aria-label="Back">‹ Back</button><p class="eyebrow">SETTINGS</p></div>
      <div class="np-card pl-card" id="pl-card">
        <p class="np-label">DRIVER</p>
        <p class="np-title" id="pl-name">—</p>
        <p class="np-meta"><span id="pl-status"></span></p>
        <button class="btn ghost small" id="pl-change" type="button">Change name</button>
        <button class="btn ghost small" id="pl-reserve" type="button" hidden>Reserve name with a PIN</button>
        <button class="btn ghost small" id="pl-pin" type="button" hidden>Change PIN</button>
        <button class="btn ghost small" id="pl-signin" type="button" hidden>Sign in with name + PIN</button>
        <button class="btn ghost small pl-delete" id="pl-delete" type="button" hidden>Delete online account</button>
      </div>
      <div class="np-card" id="np-card">
        <p class="np-label">NOW PLAYING</p>
        <p class="np-title" id="np-title">—</p>
        <div class="np-bar"><i id="np-prog"></i></div>
        <p class="np-meta"><span id="np-time">0:00</span><span id="np-next">Next ·</span></p>
        <div class="snd-pair">
          <button class="btn ghost small" id="np-onoff" type="button" aria-pressed="true">Music on</button>
          <button class="btn ghost small" id="np-skip" type="button">Next song</button>
        </div>
      </div>
      <div class="snd-row"><label for="snd-music">MUSIC</label><input id="snd-music" data-ch="music" type="range" min="0" max="100" step="5"><b></b></div>
      <div class="snd-row"><label for="snd-engine">ENGINE</label><input id="snd-engine" data-ch="engine" type="range" min="0" max="100" step="5"><b></b></div>
      <div class="snd-row"><label for="snd-road">ROAD</label><input id="snd-road" data-ch="road" type="range" min="0" max="100" step="5"><b></b></div>
      <div class="snd-row"><label for="snd-fx">EFFECTS</label><input id="snd-fx" data-ch="fx" type="range" min="0" max="100" step="5"><b></b></div>
      <div class="snd-row"><label for="snd-ui">MENUS</label><input id="snd-ui" data-ch="ui" type="range" min="0" max="100" step="5"><b></b></div>
      <div class="snd-pair">
        <button class="btn ghost small" id="snd-sfxon" type="button" aria-pressed="true">Effects on</button>
        <button class="btn ghost small" id="snd-mute" type="button" aria-pressed="false">Mute all</button>
      </div>
      <button class="btn ghost small set-haptics" id="set-haptics" type="button" aria-pressed="true">Vibration on</button>
      <p class="snd-note" id="haptics-note"></p>
      <p class="eyebrow snd-check">CONTROLS</p>
      <dl class="ctl-help">
        <dt>Touch</dt><dd>Swipe left / right to change lanes · GHOST button · pause button</dd>
        <dt>Keyboard</dt><dd>← → or A D steer · Shift Ghost · Esc / P pause · ↑ ↓ Enter in menus</dd>
        <dt>Controller</dt><dd>D-pad / stick steer · ✕ / A Ghost · MENU pause · ○ / B back · any brand</dd>
      </dl>
      <section class="save-card" id="save-card" aria-labelledby="save-title">
        <p class="eyebrow save-title" id="save-title">YOUR PROGRESS IS SAVED</p>
        <p>LongDrive automatically saves your progress on this device.</p>
        <div id="save-home">
          <p>To keep LongDrive easily accessible, add it to your Home Screen:</p>
          <ol class="save-steps" id="save-steps">
            <li>Open LongDrive in Safari.</li>
            <li>Tap the <b>Share</b> button.</li>
            <li>Select <b>Add to Home Screen</b>.</li>
            <li>Tap <b>Add</b>.</li>
          </ol>
        </div>
        <p>Your saved progress will be available when you return using the same device and browser storage.</p>
        <p class="save-online" id="save-online" hidden>Your progress is also kept online with your driver name. If this phone ever loses it, open LongDrive, tap <b>I’ve played before</b> and enter your name and PIN.</p>
        <button class="btn ghost small set-install" id="menu-install" type="button">Add to Home Screen</button>
      </section>
      <p class="eyebrow snd-check">PROGRESS FILE</p>
      <div class="snd-pair">
        <button class="btn ghost small" id="pg-export" type="button">Export</button>
        <button class="btn ghost small" id="pg-restore" type="button">Restore</button>
      </div>
      <p class="snd-note" id="pg-note">Export keeps a copy of your progress as a file — Restore brings it back, on this or a new phone.</p>
      <input id="pg-file" type="file" accept="application/json,.json" hidden>
      <button class="btn primary small snd-done" id="snd-done" type="button">Done</button>
      <p class="eyebrow snd-check dev-only">SOUND CHECK</p>
      <div class="snd-tests dev-only">
        <button class="btn ghost small" type="button" data-test="tone">Test tone</button>
        <button class="btn ghost small" type="button" data-test="engine">Engine</button>
        <button class="btn ghost small" type="button" data-test="near">Near miss</button>
        <button class="btn ghost small" type="button" data-test="ghost">Ghost</button>
        <button class="btn ghost small" type="button" data-test="crash">Crash</button>
      </div>
      <pre class="snd-diag dev-only" id="snd-diag" aria-live="polite"></pre>
      <p class="snd-note">No sound? Tap the screen once, and check the volume buttons and the silent switch.</p>
    </section>
  `;

  const $ = (id) => root.querySelector('#' + id);
  const el = {
    pause: $('hud-pause'), score: $('hud-score'), scoreVal: $('hud-score-val'), bestVal: $('hud-best-val'),
    combo: $('hud-combo'), comboVal: $('hud-combo-val'), hint: $('hud-hint'), hintText: $('hint-text'),
    pad: $('hud-pad'), toast: $('hud-toast'),
    ghostEnergy: $('ghost-energy'),
    ghostWrap: $('hud-ghost-wrap'), ghostBtn: $('hud-ghost'), ghostArc: $('ghost-arc'), ghostLeft: $('ghost-left'), ghostMax: $('ghost-max'),
    startCareer: $('start-career'), overUnlock: $('over-unlock'), overCareer: $('over-career'),
    start: $('scr-start'), cta: $('start-cta'), pauseScr: $('scr-pause'), over: $('scr-over'),
    sound: $('hud-sound'), soundScr: $('scr-sound'), mute: $('snd-mute'), sfxOn: $('snd-sfxon'),
    plName: $('pl-name'), plStatus: $('pl-status'), driverLine: $('driver-line'), overSave: $('over-save'),
    confirm: $('scr-confirm'), cfTitle: $('cf-title'), cfText: $('cf-text'), cfYes: $('cf-yes'), cfNo: $('cf-no'), menuInstall: $('menu-install'),
    npTitle: $('np-title'), npProg: $('np-prog'), npTime: $('np-time'), npNext: $('np-next'), npOnOff: $('np-onoff'), npSkip: $('np-skip'),
    overScore: $('over-score'), overNew: $('over-new'), overBest: $('over-best'), overNear: $('over-near'), overCombo: $('over-combo'),
  };
  const popups = Array.from(root.querySelectorAll('.popup'));
  let popIdx = 0;

  el.pause.addEventListener('click', () => handlers.onPause());
  // Ghost reacts on touch-down (no waiting for the finger to lift).
  el.ghostBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handlers.onGhost();
  });
  const ARC_LEN = 2 * Math.PI * 29;
  el.ghostArc.style.strokeDasharray = ARC_LEN.toFixed(2);
  let ghostKey = '';
  $('btn-resume').addEventListener('click', () => handlers.onResume());
  $('btn-restart-pause').addEventListener('click', () => handlers.onRestart());
  $('btn-restart').addEventListener('click', () => handlers.onRestart());
  $('btn-menu-over').addEventListener('click', () => handlers.onMenu && handlers.onMenu());
  $('menu-play').addEventListener('click', () => handlers.onPlay && handlers.onPlay());
  $('menu-garage').addEventListener('click', () => handlers.onGarage && handlers.onGarage());
  $('menu-settings').addEventListener('click', () => openSound(true));
  $('menu-install').addEventListener('click', () => handlers.onInstall && handlers.onInstall());
  $('menu-records').addEventListener('click', () => hud.openRecords(true));
  $('menu-board').addEventListener('click', () => handlers.onBoard && handlers.onBoard(true));
  $('lb-refresh').addEventListener('click', () => handlers.onBoardRefresh && handlers.onBoardRefresh());
  $('lb-find').addEventListener('click', () => handlers.onBoardFind && handlers.onBoardFind());
  // every "‹ Back" at the top of a screen
  for (const b of root.querySelectorAll('[data-back]')) {
    b.addEventListener('click', () => {
      if (b.closest('#scr-records')) hud.openRecords(false);
      else if (b.closest('#scr-board')) handlers.onBoard && handlers.onBoard(false);
      else if (b.closest('#scr-sound')) openSound(false);
    });
  }
  $('btn-menu-pause').addEventListener('click', () => handlers.onMenuPause && handlers.onMenuPause());
  $('pl-change').addEventListener('click', () => handlers.onChangeName && handlers.onChangeName());
  for (const [id, m] of [['pl-reserve', 'reserve'], ['pl-pin', 'pin'], ['pl-signin', 'restore'], ['pl-delete', 'delete']]) {
    $(id).addEventListener('click', () => handlers.onIdentity && handlers.onIdentity(m));
  }
  $('pg-export').addEventListener('click', () => handlers.onExport && handlers.onExport());
  $('pg-restore').addEventListener('click', () => $('pg-file').click());
  $('pg-file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f && handlers.onRestoreFile) handlers.onRestoreFile(f);
  });
  // Small yes/no dialog (Leave this run? / Restore progress?)
  let confirmCb = null;
  const answer = (yes) => {
    if (!confirmCb) return;
    const cb = confirmCb;
    confirmCb = null;
    show(el.confirm, false);
    root.classList.remove('confirm-open');
    hud.padClear();
    cb(yes);
  };
  el.cfYes.addEventListener('click', () => answer(true));
  el.cfNo.addEventListener('click', () => answer(false));
  // Sound settings
  let soundOpen = false;
  let curState = 'boot';
  const openSound = (on) => {
    soundOpen = on;
    hud.padClear();
    show(el.soundScr, on);
    root.classList.toggle('sound-open', on);
    show(el.sound, !on && curState === 'gameOver');
    if (handlers.onSoundPanel) handlers.onSoundPanel(on);
  };
  el.sound.addEventListener('click', () => openSound(true));
  $('btn-sound-pause').addEventListener('click', () => openSound(true));
  $('snd-done').addEventListener('click', () => openSound(false));
  const sliders = [...root.querySelectorAll('#scr-sound input[data-ch]')];
  for (const sl of sliders) {
    sl.addEventListener('input', () => handlers.onVolume(sl.dataset.ch, sl.value / 100));
    sl.addEventListener('change', () => handlers.onUi && handlers.onUi('nav'));
  }
  el.mute.addEventListener('click', () => handlers.onMute());
  el.sfxOn.addEventListener('click', () => handlers.onSfxOn());
  $('set-haptics').addEventListener('click', () => handlers.onHaptics && handlers.onHaptics());
  el.npOnOff.addEventListener('click', () => handlers.onMusicOn());
  el.npSkip.addEventListener('click', () => handlers.onSkip());
  const chips = [...root.querySelectorAll('[data-np]')];
  for (const b of root.querySelectorAll('[data-np-skip]')) b.addEventListener('click', (e) => { e.stopPropagation(); handlers.onSkip(); });
  for (const b of root.querySelectorAll('[data-test]')) {
    b.addEventListener('click', () => handlers.onTest && handlers.onTest(b.dataset.test));
  }
  const diagEl = $('snd-diag');
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.test || b.hasAttribute('data-np-skip') || b === el.npSkip || !handlers.onUi) return;
    const kind = b.id === 'snd-done' || b.id === 'btn-menu-over' || b.hasAttribute('data-back') ? 'back'
      : b === el.npOnOff || b === el.sfxOn || b === el.mute || b.id === 'set-haptics' ? 'toggle'
      : b.id === 'menu-settings' || b.id === 'menu-records' || b.id === 'btn-sound-pause' || b.id === 'hud-sound' ? 'open'
      : b.id === 'menu-play' || b.id === 'btn-restart' || b.id === 'btn-restart-pause' || b.id === 'btn-resume' ? null : 'select';
    if (kind) handlers.onUi(kind);
  });

  let padOn = false;
  let toastTimer = 0;
  let isReady = false;

  let shownScore = -1, shownBest = -1, shownCombo = -1, comboVisible = false, lastWrite = 0;

  function show(node, on) {
    node.classList.toggle('on', on);
  }

  const hud = {
    el,
    ready() {
      isReady = true;
      el.cta.textContent = padOn ? 'Tap or press ✕ / A' : 'Tap to start';
      el.cta.classList.add('pulse');
    },

    /** Controller present: subtle glyph, controller-aware prompts. */
    setController(on) {
      padOn = on;
      root.classList.toggle('has-pad', on);
      show(el.pad, on);
      el.hintText.textContent = on ? 'STEER D-PAD · GHOST ✕ / A' : 'SWIPE LEFT OR RIGHT';
      if (isReady) el.cta.textContent = on ? 'Tap or press ✕ / A' : 'Tap to start';
    },

    toast(text) {
      el.toast.textContent = text;
      el.toast.classList.add('on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.toast.classList.remove('on'), 2200);
    },

    /** Called on every state change. */
    setState(state) {
      root.dataset.state = state;
      curState = state;
      hud.padClear();
      if (soundOpen && state === 'playing') openSound(false);
      if (confirmCb && state !== 'paused') answer(false);
      show(el.sound, !soundOpen && state === 'gameOver');
      show(el.start, state === 'ready');
      show(el.pauseScr, state === 'paused');
      show(el.over, state === 'gameOver');
      show(el.pause, state === 'playing');
      show(el.ghostWrap, state === 'playing');
      show(el.score, state !== 'boot');
      // The swipe hint belongs to the start screen; during a run the bottom
      // corner is the Ghost button's, so the two never overlap.
      show(el.hint, state === 'ready');
      if (state !== 'playing') hud.setCombo(0);
    },

    /** Per-frame update (cheap: only writes text when it changes). */
    update(now, score, best, combo, runTime, playing) {
      if (score !== shownScore && now - lastWrite > 45) {
        shownScore = score;
        lastWrite = now;
        el.scoreVal.textContent = fmt(score);
      }
      if (best !== shownBest) {
        shownBest = best;
        el.bestVal.textContent = fmt(best);
      }
      hud.setCombo(combo);

    },

    setCombo(combo) {
      const visible = combo >= 2;
      if (visible !== comboVisible) {
        comboVisible = visible;
        show(el.combo, visible);
      }
      if (visible && combo !== shownCombo) {
        shownCombo = combo;
        el.comboVal.textContent = 'x' + combo;
        el.combo.classList.remove('bump');
        void el.combo.offsetWidth; // restart the animation
        el.combo.classList.add('bump');
      }
      if (!visible) shownCombo = -1;
    },

    /** "+points" pop-up at a screen position. */
    popup(points, x, y, text, tone) {
      const p = popups[popIdx];
      popIdx = (popIdx + 1) % popups.length;
      p.textContent = text || '+' + points;
      p.classList.toggle('ice', !!text && tone !== 'lime');
      p.classList.toggle('nm', tone === 'lime');
      p.style.left = x + 'px';
      p.style.top = y + 'px';
      p.classList.remove('go');
      void p.offsetWidth;
      p.classList.add('go');
    },

    /**
     * Ghost button, energy meter (0–3 segments) and "GHOST charges/storage".
     * Cheap: only touches the DOM when something changes.
     */
    setGhost(charges, capacity, energy, active, frac, locked, need = 3) {
      const st = active ? 'active' : charges > 0 && !locked ? 'ready' : charges > 0 ? 'locked' : 'empty';
      const key = charges + '|' + capacity + '|' + energy + '|' + st + '|' + need;
      if (key !== ghostKey) {
        ghostKey = key;
        // one segment per near miss needed for the next charge (3, 4, 5 …)
        if (el.ghostEnergy.children.length !== need) {
          el.ghostEnergy.innerHTML = '<i></i>'.repeat(need);
          el.ghostEnergy.dataset.need = String(need);
        }
        el.ghostLeft.textContent = String(charges);
        el.ghostMax.textContent = '/' + capacity;
        el.ghostWrap.dataset.state = st;
        el.ghostWrap.dataset.energy = String(energy);
        const pips = el.ghostEnergy.children;
        for (let i = 0; i < pips.length; i++) pips[i].classList.toggle('on', i < energy);
        el.ghostBtn.setAttribute('aria-label', `Ghost: ${charges} of ${capacity} stored, ${energy} of ${need} near misses toward the next`);
        if (!active) el.ghostArc.style.strokeDashoffset = st === 'empty' ? ARC_LEN.toFixed(2) : '0';
      }
      if (active) el.ghostArc.style.strokeDashoffset = (ARC_LEN * (1 - frac)).toFixed(2);
    },

    /** Brief feedback: 'energy' (segment filled), 'charge' (+1 stored), 'full' (cycle completed, storage full). */
    ghostEvent(evt) {
      const cls = evt === 'charge' ? 'fx-charge' : evt === 'full' ? 'fx-full' : 'fx-energy';
      el.ghostWrap.classList.remove('fx-charge', 'fx-full', 'fx-energy');
      void el.ghostWrap.offsetWidth; // restart the animation
      el.ghostWrap.classList.add(cls);
    },

    get soundOpen() { return soundOpen; },
    /** Records screen (real numbers from the save; no online rankings until a leaderboard exists). */
    openRecords(on) {
      const scr = root.querySelector('#scr-records');
      if (on && handlers.getRecords) {
        const rows = handlers.getRecords();
        root.querySelector('#rec-list').innerHTML = rows.map(([k, v]) => `<div class="rec-row"><span>${k}</span><b>${v}</b></div>`).join('');
      }
      show(scr, on);
      root.classList.toggle('records-open', on);
      hud.padClear();
    },
    get recordsOpen() { return root.querySelector('#scr-records').classList.contains('on'); },

    // ---- World ranking ----
    setBoardButton(on) { root.querySelector('#menu-board').hidden = !on; },
    openBoard(on) {
      const scr = root.querySelector('#scr-board');
      show(scr, on);
      root.classList.toggle('board-open', on);
      if (on) scr.scrollTop = 0;
      hud.padClear();
    },
    get boardOpen() { return root.querySelector('#scr-board').classList.contains('on'); },
    /**
     * Draw the ranking. m: { state: 'loading'|'ok'|'empty'|'offline'|'error'|'off', message,
     *   rows, total, at, cached, meName, me: row|null, meText, canFind, around: rows }
     */
    renderBoard(m) {
      const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const km = (d) => (d / 1000).toFixed(2);
      const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const mine = norm(m.meName);
      const row = (x) => `<li class="lb-row${mine && norm(x.name) === mine ? ' me' : ''}${x.rank <= 3 ? ' podium' : ''}" data-rank="${x.rank}">
        <span class="lb-rank">${x.rank}</span>
        <span class="lb-name">${esc(x.name)}<small>${esc(m.carName ? m.carName(x.car) : x.car)} · ${x.runs} run${x.runs === 1 ? '' : 's'}</small></span>
        <span class="lb-dist">${km(x.distance)}<i> KM</i><small>${x.score.toLocaleString('en-US')} PTS</small></span></li>`;
      root.querySelector('#lb-state').textContent = m.message || '';
      root.querySelector('#lb-state').dataset.state = m.state;
      root.querySelector('#lb-sub').textContent = m.total ? `Longest single run · ${m.total.toLocaleString('en-US')} driver${m.total === 1 ? '' : 's'}` : 'Longest single run';
      root.querySelector('#lb-list').innerHTML = (m.rows || []).map(row).join('');
      const around = root.querySelector('#lb-around');
      around.hidden = !(m.around && m.around.length);
      around.innerHTML = (m.around || []).map(row).join('');
      const meBox = root.querySelector('#lb-me');
      meBox.hidden = !m.meText;
      root.querySelector('#lb-me-text').innerHTML = m.meText || '';
      root.querySelector('#lb-find').hidden = !m.canFind;
    },
    /** Scroll the driver's own row into view and pulse it. */
    showMyRow() {
      const scr = root.querySelector('#scr-board');
      const el = scr.querySelector('.lb-row.me');
      if (!el) return false;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse');
      return true;
    },
    /** Game over: distance + personal best, and the world-ranking line. tone: ''|'good'|'record'|'muted' */
    setOverRank({ dist, global, tone = '' } = {}) {
      const box = root.querySelector('#over-rank');
      box.hidden = !dist && !global;
      root.querySelector('#or-dist').innerHTML = dist || '';
      const g = root.querySelector('#or-global');
      g.textContent = global || '';
      g.dataset.tone = tone;
    },
    /** A yes/no question over the current screen. cb(true|false). */
    ask({ title, text = '', yes, no }, cb) {
      el.cfTitle.textContent = title;
      el.cfText.textContent = text;
      el.cfYes.textContent = yes;
      el.cfNo.textContent = no;
      confirmCb = cb;
      hud.padClear();
      show(el.confirm, true);
      root.classList.add('confirm-open');
    },
    get confirmOpen() { return !!confirmCb; },
    /** ○/B, Esc: the safe answer. */
    confirmBack() { answer(false); },
    /** Driver name + how it is held, in the menu and Settings. */
    /** Which identity buttons Settings offers: { reserve, pin, signin } (only with the online registry). */
    setPlayerActions(a = {}) {
      root.querySelector('#pl-reserve').hidden = !a.reserve;
      root.querySelector('#pl-pin').hidden = !a.pin;
      root.querySelector('#pl-signin').hidden = !a.signin;
      root.querySelector('#pl-delete').hidden = !a.del;
    },
    setPlayer(handle, statusText) {
      el.plName.textContent = handle || '—';
      el.plStatus.textContent = statusText || '';
      el.driverLine.textContent = handle ? `DRIVER · ${handle}` : '';
    },
    setInstallButton(on) { el.menuInstall.hidden = !on; },
    setSaveOnline(on) { root.querySelector('#save-online').hidden = !on; },
    /** Settings → YOUR PROGRESS IS SAVED: the Home Screen steps for this browser (null = already installed). */
    setHomeSteps(steps) {
      const box = root.querySelector('#save-home');
      box.hidden = !steps;
      if (steps) root.querySelector('#save-steps').innerHTML = steps.map((t) => `<li>${t}</li>`).join('');
    },
    /** Game over: Saving… / Progress saved / Unable to save (only after the write is verified). */
    setSaveLine(st) {
      // online states (signed-in players): saved here first, then confirmed online
      const t = st === 'saving' ? 'Saving…' : st === 'saved' ? 'Progress saved'
        : st === 'uploading' ? 'Saved on this phone · uploading…'
        : st === 'online' ? 'Saved on this phone and online'
        : st === 'phone' ? 'Saved on this phone · online when connected'
        : st === 'failed' ? 'Unable to save — progress on this device may not be kept' : '';
      el.overSave.textContent = t;
      el.overSave.dataset.state = st || '';
    },
    /** The Garage covers the start screen while it is open. */
    setGarage(on) {
      root.classList.toggle('garage-open', on);
      hud.padClear();
      show(el.start, !on && curState === 'ready');
      show(el.hint, !on && curState === 'ready');
    },

    // ---- Controller menu navigation: a highlight moves over the buttons
    // (and sliders) of whatever screen is on top; ✕/A presses it.
    padFocusables() {
      const gar = root.querySelector('#scr-garage.on');
      const top = root.querySelector('#scr-confirm.on') || root.querySelector('#scr-install.on') || root.querySelector('#scr-welcome.on') || root.querySelector('#scr-records.on') || root.querySelector('#scr-board.on');
      const layer = top || (soundOpen ? el.soundScr : gar || root.querySelector('.screen.on:not(#scr-sound)'));
      const list = layer ? [...layer.querySelectorAll('button, input[type=range]')] : [];
      if (!top && !soundOpen && !gar && el.sound.classList.contains('on')) list.push(el.sound);
      return list.filter((n) => n.offsetParent !== null && getComputedStyle(n).visibility !== 'hidden');
    },
    padFocused() {
      const f = root.querySelector('.pad-focus');
      return f && hud.padFocusables().includes(f) ? f : null;
    },
    padClear() {
      for (const n of root.querySelectorAll('.pad-focus')) n.classList.remove('pad-focus');
    },
    /** dir: 'up' | 'down' | 'left' | 'right'. Returns true if handled. */
    padNav(dir) {
      const items = hud.padFocusables();
      if (!items.length) return false;
      const cur = hud.padFocused();
      if (cur && cur.type === 'range' && (dir === 'left' || dir === 'right')) {
        cur.value = String(Math.max(0, Math.min(100, +cur.value + (dir === 'left' ? -10 : 10))));
        cur.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      }
      // ←/→ only move an existing highlight; ↑/↓ start one. (So steering
      // inputs on the start screen never select anything by accident.)
      if (!cur && (dir === 'left' || dir === 'right')) return false;
      const step = dir === 'up' || dir === 'left' ? -1 : 1;
      const i = cur ? items.indexOf(cur) : step > 0 ? -1 : items.length;
      const next = items[(i + step + items.length) % items.length];
      hud.padClear();
      next.classList.add('pad-focus');
      if (handlers.onUi) handlers.onUi('nav');
      return true;
    },
    /** ✕/A on a menu: press the highlighted control. False if nothing is highlighted. */
    padActivate() {
      const f = hud.padFocused();
      if (!f) return false;
      if (f.type !== 'range' && !f.disabled) f.click();
      return true;
    },
    /** Sound diagnostics text (shown in the sound panel). */
    setDiag(d) {
      const pct = (v) => Math.round(v * 100) + '%';
      const mx = d.mix || {};
      const m = d.music || {};
      const lines = [
        `FILES     ${d.files}/${d.filesTotal || '?'} loaded`,
        `CONTEXT   ${d.context} · unlocked ${d.unlocked ? 'yes' : 'no — tap a test button'}`,
        `SESSION   ${d.session}`,
        `OUTPUT    ${d.muted ? 'MUTED' : 'not muted'} · effects ${d.sfxOn ? 'on' : 'OFF'} · music ${d.musicOn ? 'on' : 'OFF'}`,
        `MIX       music ${pct(mx.music || 0)} engine ${pct(mx.engine || 0)} road ${pct(mx.road || 0)} fx ${pct(mx.fx || 0)} menus ${pct(mx.ui || 0)}`,
        `SONG      ${m.title ? `${m.title} ${m.playing ? '▶' : '❚❚'}` : '—'}${m.blocked ? ' · ' + m.blocked : ''}`,
        `PLAYING   ${d.playing.length ? d.playing.join(', ') : 'nothing'}`,
        `LAST TEST ${d.lastTest || '—'}`,
        `ERRORS    ${d.errors.length ? d.errors.join(' | ') : 'none'}`,
      ];
      const text = lines.join('\n');
      if (diagEl.textContent !== text) diagEl.textContent = text;
    },
    openSound,
    /** Reflect the current sound settings in the panel and the speaker icon. */
    setSound(st) {
      for (const sl of sliders) {
        const v = st[sl.dataset.ch];
        sl.value = String(Math.round(v * 100));
        sl.nextElementSibling.textContent = Math.round(v * 100) + '%';
      }
      el.npOnOff.textContent = st.musicOn ? 'Music on' : 'Music off';
      el.npOnOff.setAttribute('aria-pressed', String(st.musicOn));
      el.npOnOff.classList.toggle('off', !st.musicOn);
      el.sfxOn.textContent = st.sfxOn ? 'Effects on' : 'Effects off';
      el.sfxOn.setAttribute('aria-pressed', String(st.sfxOn));
      el.sfxOn.classList.toggle('off', !st.sfxOn);
      el.mute.textContent = st.muted ? 'Unmute' : 'Mute all';
      el.mute.setAttribute('aria-pressed', String(st.muted));
      root.classList.toggle('muted', st.muted);
      root.classList.toggle('music-off', !st.musicOn);
    },
    /** Vibration switch + an honest line about what this device can do. */
    setHaptics(on, sup) {
      const b = root.querySelector('#set-haptics');
      b.textContent = on ? 'Vibration on' : 'Vibration off';
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('off', !on);
      root.querySelector('#haptics-note').textContent = sup.pad ? 'Your controller can rumble.'
        : sup.phone ? 'This phone can vibrate.'
        : sup.ios ? 'iPhone browsers can’t vibrate the phone or rumble a controller. Steering shows a touch ring instead, and some iOS versions add a light tick.'
        : 'This device has no vibration the game can use. A controller that supports rumble will vibrate.';
    },
    /** Now playing: title, progress, next song (panel + the small chips). */
    setNowPlaying(np) {
      const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
      const title = !np.on ? 'Music off' : np.title || (np.blocked ? 'Tap to start music' : 'Starting…');
      if (el.npTitle.textContent !== title) el.npTitle.textContent = title;
      const frac = np.on && np.dur ? Math.min(1, np.pos / np.dur) : 0;
      el.npProg.style.transform = `scaleX(${frac.toFixed(4)})`;
      const time = np.on && np.title ? `${mmss(np.pos)} / ${mmss(np.dur)}` : '';
      if (el.npTime.textContent !== time) el.npTime.textContent = time;
      const next = np.on ? `Next · ${np.next}` : '';
      if (el.npNext.textContent !== next) el.npNext.textContent = next;
      el.npSkip.disabled = !np.on;
      for (const c of chips) {
        const t = c.querySelector('.np-chip-title');
        if (t.textContent !== title) t.textContent = title;
        c.classList.toggle('off', !np.on);
      }
    },

    /** Career line on the start screen. */
    setCareer(text) {
      el.startCareer.textContent = text;
    },

    gameOver(result, best, isNew, career) {
      const lines = [];
      if (career && career.newCars && career.newCars.length) lines.push(`NEW CAR UNLOCKED · ${career.newCars.join(' · ').toUpperCase()}`);
      if (career && career.newPaints && career.newPaints.length) lines.push(`NEW PAINT · ${career.newPaints.join(' · ').toUpperCase()}`);
      if (career && career.unlocked) lines.push(`GHOST STORAGE UPGRADED · ${career.capacity}`);
      el.overUnlock.textContent = lines.join('  ·  ');
      show(el.overUnlock, lines.length > 0);
      el.overCareer.textContent = career ? career.line : '';
      el.overScore.textContent = fmt(result.score);
      el.overBest.textContent = fmt(best);
      el.overNear.textContent = String(result.nearMisses);
      el.overCombo.textContent = result.bestCombo >= 2 ? 'x' + result.bestCombo : '—';
      show(el.overNew, isNew);
      shownScore = -1;
    },
  };
  return hud;
}
