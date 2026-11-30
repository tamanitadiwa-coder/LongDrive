// LongDrive — HUD and screens (HTML over the canvas).
//
// Layout follows the reference: pause button top-left, score + best
// top-right, combo panel on the left, "+points" pop-ups beside the car,
// swipe hint at the bottom. Start, pause and game-over screens are kept
// minimal. Text is only rewritten when its value changes.

const fmt = (n) => Math.floor(n).toLocaleString('en-US');

const HINT_SVG = `
<svg class="hint-art" viewBox="0 0 220 64" aria-hidden="true">
  <g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 30 H78"/><path d="M20 18 L8 30 L20 42"/>
    <path d="M142 30 H212"/><path d="M200 18 L212 30 L200 42"/>
    <path d="M104 38 V14 a5 5 0 0 1 10 0 V31 M114 27 a5 5 0 0 1 10 0 V33 M124 30 a5 5 0 0 1 9 1 V44
             c0 9 -6 17 -16 17 h-4 c-6 0 -10 -3 -13 -8 l-8 -13 a4.5 4.5 0 0 1 7.5 -5 l4.5 5.5"/>
  </g>
</svg>`;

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
    <div id="hud-hint">${HINT_SVG}<p>SWIPE LEFT OR RIGHT</p></div>

    <section class="screen" id="scr-start">
      <h1 class="wordmark">Long<span>Drive</span></h1>
      <p class="cta" id="start-cta">Loading…</p>
    </section>

    <section class="screen dim" id="scr-pause">
      <p class="eyebrow">PAUSED</p>
      <button class="btn primary" id="btn-resume" type="button">Resume</button>
      <button class="btn ghost" id="btn-restart-pause" type="button">Restart</button>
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
      <button class="btn primary" id="btn-restart" type="button">Restart</button>
    </section>
  `;

  const $ = (id) => root.querySelector('#' + id);
  const el = {
    pause: $('hud-pause'), score: $('hud-score'), scoreVal: $('hud-score-val'), bestVal: $('hud-best-val'),
    combo: $('hud-combo'), comboVal: $('hud-combo-val'), hint: $('hud-hint'),
    start: $('scr-start'), cta: $('start-cta'), pauseScr: $('scr-pause'), over: $('scr-over'),
    overScore: $('over-score'), overNew: $('over-new'), overBest: $('over-best'), overNear: $('over-near'), overCombo: $('over-combo'),
  };
  const popups = Array.from(root.querySelectorAll('.popup'));
  let popIdx = 0;

  el.pause.addEventListener('click', () => handlers.onPause());
  $('btn-resume').addEventListener('click', () => handlers.onResume());
  $('btn-restart-pause').addEventListener('click', () => handlers.onRestart());
  $('btn-restart').addEventListener('click', () => handlers.onRestart());

  let shownScore = -1, shownBest = -1, shownCombo = -1, comboVisible = false, lastWrite = 0;

  function show(node, on) {
    node.classList.toggle('on', on);
  }

  const hud = {
    el,
    ready() {
      el.cta.textContent = 'Tap to start';
      el.cta.classList.add('pulse');
    },

    /** Called on every state change. */
    setState(state) {
      root.dataset.state = state;
      show(el.start, state === 'ready');
      show(el.pauseScr, state === 'paused');
      show(el.over, state === 'gameOver');
      show(el.pause, state === 'playing');
      show(el.score, state !== 'boot');
      if (state === 'ready' || state === 'playing') {
        show(el.hint, true);
      }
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
      if (playing && runTime > 3.2) show(el.hint, false);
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
    popup(points, x, y) {
      const p = popups[popIdx];
      popIdx = (popIdx + 1) % popups.length;
      p.textContent = '+' + points;
      p.style.left = x + 'px';
      p.style.top = y + 'px';
      p.classList.remove('go');
      void p.offsetWidth;
      p.classList.add('go');
    },

    gameOver(result, best, isNew) {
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
