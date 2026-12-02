// LongDrive — Garage (Stage 2.5): a dark showroom for the player's collection.
//
// Each car is a pre-rendered 16-frame turntable (assets/garage/<id>.webp,
// made by tools/render-vehicles.py --garage) with three layers — lit base,
// clear coat, paint mask — so any paint can be applied here, exactly like
// the in-game sprites. Only the car on show (and its neighbours, shortly
// after) is loaded; the animation runs only while the Garage is open.
//
// Everything is a normal button, so touch, keyboard (← → browse, Enter,
// Esc) and controllers (via the HUD's highlight navigation) all work.

const TAU = Math.PI * 2;
const SPIN_SEC = 18; // one slow turn

export function createGarage({ root, storage, cars, paints, version, handlers }) {
  const section = document.createElement('section');
  section.className = 'screen';
  section.id = 'scr-garage';
  section.setAttribute('data-ui', '');
  section.setAttribute('aria-label', 'Garage');
  section.innerHTML = `
    <header class="gar-top">
      <button class="gar-back" id="gar-back" type="button" aria-label="Back to menu">‹ Back</button>
      <p class="eyebrow">GARAGE</p>
      <p class="gar-total" id="gar-total"></p>
    </header>
    <div class="gar-stage">
      <div class="gar-floor"></div>
      <canvas id="gar-canvas" aria-hidden="true"></canvas>
      <p class="gar-loading" id="gar-loading">LOADING…</p>
      <button class="gar-arrow l" id="gar-prev" type="button" aria-label="Previous car">‹</button>
      <button class="gar-arrow r" id="gar-next" type="button" aria-label="Next car">›</button>
    </div>
    <div class="gar-info">
      <p class="gar-index" id="gar-index"></p>
      <h2 class="gar-name" id="gar-name"></h2>
      <p class="gar-kind" id="gar-kind"></p>
      <p class="gar-status" id="gar-status"></p>
      <div class="gar-progress" id="gar-progress"><div class="gar-track"><i id="gar-bar"></i></div><span id="gar-prog-text"></span></div>
      <dl class="gar-stats" id="gar-stats"></dl>
      <div class="gar-paints" id="gar-paints" role="group" aria-label="Paint"></div>
      <p class="gar-paint-name" id="gar-paint-name"></p>
      <p class="gar-paint-next" id="gar-paint-next"></p>
      <button class="btn primary" id="gar-action" type="button"></button>
    </div>`;
  root.appendChild(section);

  const $ = (id) => section.querySelector('#' + id);
  const cv = $('gar-canvas');
  const cx = cv.getContext('2d');
  const el = {
    total: $('gar-total'), index: $('gar-index'), name: $('gar-name'), kind: $('gar-kind'), status: $('gar-status'),
    progress: $('gar-progress'), bar: $('gar-bar'), progText: $('gar-prog-text'), stats: $('gar-stats'),
    paints: $('gar-paints'), paintName: $('gar-paint-name'), paintNext: $('gar-paint-next'), action: $('gar-action'), loading: $('gar-loading'),
  };

  // paint swatches
  for (const [key, p] of Object.entries(paints)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gar-swatch';
    b.dataset.paint = key;
    b.style.setProperty('--sw', p.hex);
    b.setAttribute('aria-label', p.name);
    b.innerHTML = '<span class="gar-lock" aria-hidden="true"></span>';
    b.addEventListener('click', () => setPaint(key));
    el.paints.appendChild(b);
  }

  // stats: honest numbers from the config (they are what the game uses)
  const lcs = cars.map((c) => c.laneChangeSec), ws = cars.map((c) => c.w), ls = cars.map((c) => c.l);
  const span = (arr, v, invert) => {
    const lo = Math.min(...arr), hi = Math.max(...arr);
    const t = hi - lo < 1e-9 ? 0.5 : (v - lo) / (hi - lo);
    return 0.35 + 0.6 * (invert ? 1 - t : t);
  };

  let open = false;
  let idx = 0;
  let meta = null;           // garage.json
  const atlases = {};        // id → Promise<Image>
  let frames = null;         // tinted frame canvases for the car on show
  let framesKey = '';
  let angle = 0;
  let vel = 0;        // rad/s left over from a flick (decays: inertia)
  let idle = 99;      // seconds since the last drag (auto-rotate eases back in)
  let lastT = 0;
  const refl = document.createElement('canvas'); // floor reflection buffer
  const rc = refl.getContext('2d');
  let raf = 0;
  let drag = null;
  let showT = 0;             // for the fade/slide between cars

  const car = () => cars[idx];
  const owned = (c) => !!storage.data.garage.owned[c.id];
  const km = (m) => (m / 1000).toFixed(1);

  async function loadMeta() {
    if (!meta) meta = fetch(`assets/garage/garage.json?v=${version}`).then((r) => r.json());
    return meta;
  }
  function loadAtlas(id) {
    if (!atlases[id]) {
      atlases[id] = loadMeta().then((m) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => { delete atlases[id]; reject(new Error('garage art ' + id)); };
        img.src = `assets/garage/${m[id].file}?v=${version}`;
      }));
    }
    return atlases[id];
  }

  /** Builds the tinted frames (one per view) for the car on show (locked cars are shown dark). */
  async function prepare() {
    const c = car();
    const isOwned = owned(c);
    const paint = isOwned ? storage.data.garage.paint[c.id] : c.paint;
    const key = `${c.id}|${paint}|${isOwned}`;
    if (key === framesKey && frames) return;
    el.loading.classList.add('on');
    let img, m;
    try {
      [img, m] = await Promise.all([loadAtlas(c.id), loadMeta()]);
    } catch (e) {
      el.loading.textContent = 'COULD NOT LOAD';
      return;
    }
    if (car().id !== c.id) return; // browsed on meanwhile
    const g = m[c.id];
    const out = [];
    const tint = document.createElement('canvas');
    tint.width = g.fw; tint.height = g.fh;
    const tg = tint.getContext('2d');
    for (let k = 0; k < g.frames; k++) {
      const sx = (k % g.cols) * g.fw, sy = Math.floor(k / g.cols) * g.fh, L = g.fh * g.rows;
      const f = document.createElement('canvas');
      f.width = g.fw; f.height = g.fh;
      const fc = f.getContext('2d');
      fc.drawImage(img, sx, sy, g.fw, g.fh, 0, 0, g.fw, g.fh);                 // base (+ floor shadow)
      tg.globalCompositeOperation = 'source-over';
      tg.clearRect(0, 0, g.fw, g.fh);
      tg.drawImage(img, sx, sy + 2 * L, g.fw, g.fh, 0, 0, g.fw, g.fh);         // paint mask
      tg.globalCompositeOperation = 'source-in';
      tg.fillStyle = paints[paint].hex;
      tg.fillRect(0, 0, g.fw, g.fh);
      fc.globalCompositeOperation = 'multiply';
      fc.drawImage(tint, 0, 0);
      fc.globalCompositeOperation = 'destination-in';
      fc.drawImage(img, sx, sy, g.fw, g.fh, 0, 0, g.fw, g.fh);
      fc.globalCompositeOperation = 'source-over';
      fc.drawImage(img, sx, sy + L, g.fw, g.fh, 0, 0, g.fw, g.fh);             // clear coat
      if (!isOwned) {
        fc.globalCompositeOperation = 'source-atop';
        fc.fillStyle = 'rgba(2,4,10,0.72)';
        fc.fillRect(0, 0, g.fw, g.fh);
        fc.globalCompositeOperation = 'source-over';
      }
      out.push(f);
    }
    frames = out;
    frames.meta = g;
    // keep only this car's and its neighbours' pictures in memory (phones have little)
    const keep = new Set([-1, 0, 1].map((o) => cars[(idx + o + cars.length) % cars.length].id));
    for (const id of Object.keys(atlases)) if (!keep.has(id)) delete atlases[id];
    framesKey = key;
    el.loading.classList.remove('on');
    // neighbours, a moment later (never everything at once)
    setTimeout(() => {
      if (!open) return;
      loadAtlas(cars[(idx + 1) % cars.length].id).catch(() => {});
      loadAtlas(cars[(idx + cars.length - 1) % cars.length].id).catch(() => {});
    }, 600);
  }

  function resize() {
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  }

  function draw(t) {
    if (!open) return;
    raf = requestAnimationFrame(draw);
    const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 0;
    lastT = t;
    if (!drag) {
      // a flick keeps turning and slows down; then the slow showroom spin eases back in
      angle += vel * dt;
      vel *= Math.exp(-dt * 2.6);
      if (Math.abs(vel) < 0.02) vel = 0;
      idle += dt;
      const auto = Math.min(1, Math.max(0, (idle - 1.6) / 1.4));
      angle += (auto * dt * TAU) / SPIN_SEC;
    }
    resize();
    const W = cv.width, H = cv.height;
    cx.clearRect(0, 0, W, H);
    if (!frames) return;
    const g = frames.meta;
    const n = frames.length;
    const f = (((angle / TAU) * n) % n + n) % n;
    const i0 = Math.floor(f) % n, i1 = (i0 + 1) % n;
    // hold each view, then a short dissolve into the next (a long crossfade
    // between two different angles would look like a double exposure)
    const a = Math.max(0, (f - Math.floor(f) - 0.72) / 0.28);
    // fit the frame: car width ≈ 92% of the canvas, ground centre at 64% height
    const scale = Math.min((W * 0.94) / g.fw, (H * 0.92) / g.fh);
    const dw = g.fw * scale, dh = g.fh * scale;
    const ease = Math.min(1, (t - showT) / 260);
    const slide = (1 - ease * (2 - ease)) * 28 * (W / 400) * slideDir;
    const x = (W - dw) / 2 + slide;
    const y = H * 0.66 - g.ay * scale;
    const gy = y + g.ay * scale; // the floor line under the car (fixed: the camera never moves)
    // showroom floor: a soft pool of light under the car, ice at the centre
    const pool = cx.createRadialGradient(W / 2, gy, 0, W / 2, gy, dw * 0.62);
    pool.addColorStop(0, 'rgba(111, 227, 255, 0.13)');
    pool.addColorStop(0.45, 'rgba(29, 45, 85, 0.16)');
    pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
    cx.save();
    cx.translate(W / 2, gy);
    cx.scale(1, 0.2);
    cx.translate(-W / 2, -gy);
    cx.fillStyle = pool;
    cx.fillRect(0, gy - dw * 0.62, W, dw * 1.24);
    cx.restore();
    // a faint reflection in the polished floor (the same view, mirrored and fading out)
    const rh = Math.round(dh * 0.55);
    if (refl.width !== Math.round(dw) || refl.height !== rh) { refl.width = Math.round(dw); refl.height = rh; }
    rc.clearRect(0, 0, refl.width, rh);
    rc.save();
    rc.scale(1, -1);
    rc.globalAlpha = 1;
    rc.drawImage(frames[i0], 0, -(gy - y), dw, dh);
    if (a > 0) { rc.globalAlpha = a; rc.drawImage(frames[i1], 0, -(gy - y), dw, dh); }
    rc.restore();
    rc.globalCompositeOperation = 'destination-in';
    const fade = rc.createLinearGradient(0, 0, 0, rh);
    fade.addColorStop(0, 'rgba(0,0,0,0.20)');
    fade.addColorStop(0.5, 'rgba(0,0,0,0.05)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    rc.fillStyle = fade;
    rc.fillRect(0, 0, refl.width, rh);
    rc.globalCompositeOperation = 'source-over';
    cx.globalAlpha = ease;
    cx.drawImage(refl, x, gy);
    // the car (its contact shadows are part of each view)
    cx.drawImage(frames[i0], x, y, dw, dh);
    if (a > 0) {
      cx.globalAlpha = ease * a;
      cx.drawImage(frames[i1], x, y, dw, dh);
    }
    cx.globalAlpha = 1;
  }
  let slideDir = 0;

  function render() {
    const c = car();
    const d = storage.data;
    const isOwned = owned(c);
    const selected = d.garage.selected === c.id;
    const dist = d.career.distance;
    el.total.textContent = `TOTAL ${km(dist)} KM`;
    el.index.textContent = `${idx + 1} / ${cars.length}`;
    el.name.textContent = c.name;
    el.kind.textContent = c.kind;
    section.classList.toggle('locked', !isOwned);
    if (isOwned) {
      el.status.textContent = selected ? 'SELECTED' : 'OWNED';
    } else {
      el.status.textContent = `LOCKED · DRIVE ${c.unlockKm} KM IN TOTAL`;
    }
    // progress towards this car (locked) or the next locked one (owned)
    const target = isOwned ? cars.find((x) => !owned(x)) : c;
    if (target) {
      const need = target.unlockKm * 1000;
      el.bar.style.width = `${Math.min(100, (dist / need) * 100).toFixed(1)}%`;
      el.progText.textContent = isOwned
        ? `NEXT: ${target.name.toUpperCase()} · ${km(dist)} / ${target.unlockKm} KM`
        : `${km(dist)} / ${target.unlockKm} KM`;
      el.progress.classList.add('on');
    } else {
      el.bar.style.width = '100%';
      el.progText.textContent = 'COLLECTION COMPLETE';
      el.progress.classList.add('on');
    }
    el.stats.innerHTML = [
      ['AGILITY', `${c.laneChangeSec.toFixed(3)} s lane change`, span(lcs, c.laneChangeSec, true)],
      ['WIDTH', `${c.w.toFixed(2)} m`, span(ws, c.w, false)],
      ['LENGTH', `${c.l.toFixed(2)} m`, span(ls, c.l, false)],
    ].map(([k, v, b]) => `<div><dt>${k}</dt><dd><i style="width:${(b * 100).toFixed(0)}%"></i></dd><span>${v}</span></div>`).join('');
    const paint = isOwned ? d.garage.paint[c.id] : c.paint;
    for (const b of el.paints.children) {
      const k = b.dataset.paint;
      const earned = !!d.garage.paints[k];
      b.classList.toggle('on', b.dataset.paint === paint);
      b.classList.toggle('locked', !earned);
      b.disabled = !isOwned;
      b.setAttribute('aria-label', earned ? paints[k].name : `${paints[k].name} · locked · ${paints[k].unlockKm} km`);
    }
    el.paintName.textContent = paintNote || (isOwned ? paints[paint].name : 'PAINT THIS CAR ONCE IT IS YOURS');
    paintNote = '';
    // progress towards the next colour on the career-distance ladder
    const nextPaint = Object.entries(paints).find(([k]) => !d.garage.paints[k]);
    el.paintNext.textContent = nextPaint
      ? `NEXT PAINT: ${nextPaint[1].name.toUpperCase()} · ${km(dist)} / ${nextPaint[1].unlockKm} KM`
      : 'EVERY PAINT UNLOCKED';
    el.action.disabled = !isOwned;
    el.action.textContent = !isOwned ? 'Locked' : selected ? 'Drive' : 'Select';
  }

  function show(i, dir = 0) {
    idx = (i + cars.length) % cars.length;
    slideDir = dir;
    showT = performance.now();
    render();
    prepare();
  }

  function browse(step) {
    if (handlers.onUi) handlers.onUi();
    show(idx + step, step);
  }

  let paintNote = '';
  function setPaint(key) {
    const c = car();
    if (!storage.paintUnlocked(key)) {
      // a locked colour: say what it takes, change nothing
      paintNote = `${paints[key].name.toUpperCase()} · UNLOCKS AT ${paints[key].unlockKm} KM`;
      render();
      return;
    }
    if (!storage.setPaint(c.id, key)) return;
    render();
    prepare();
    if (storage.data.garage.selected === c.id && handlers.onCarChange) handlers.onCarChange();
  }

  /** Select (owned, not selected) or Drive (selected). */
  function action() {
    const c = car();
    if (!owned(c)) return false;
    if (storage.data.garage.selected !== c.id) {
      storage.selectCar(c.id);
      render();
      if (handlers.onCarChange) handlers.onCarChange();
      return true;
    }
    if (handlers.onDrive) handlers.onDrive();
    return true;
  }

  $('gar-back').addEventListener('click', () => handlers.onClose());
  $('gar-prev').addEventListener('click', () => browse(-1));
  $('gar-next').addEventListener('click', () => browse(1));
  el.action.addEventListener('click', action);

  // drag the car round (touch or mouse)
  cv.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, a: angle, id: e.pointerId, lx: e.clientX, lt: performance.now() };
    vel = 0;
    idle = 0;
    try { cv.setPointerCapture(e.pointerId); } catch (_) { /* fine */ }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const k = (TAU * 0.9) / Math.max(1, cv.clientWidth);
    angle = drag.a - (e.clientX - drag.x) * k;
    const now = performance.now(), dtm = Math.max(1, now - drag.lt);
    drag.v = (-(e.clientX - drag.lx) * k) / (dtm / 1000);  // follow the finger's speed
    drag.lx = e.clientX; drag.lt = now;
  });
  const endDrag = () => {
    if (drag && performance.now() - drag.lt < 80) vel = Math.max(-9, Math.min(9, drag.v || 0)); // a flick spins on
    drag = null;
    idle = 0;
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);

  return {
    el: section,
    get open() { return open; },
    get index() { return idx; },
    get car() { return car(); },
    get framesReady() { return !!frames && framesKey.startsWith(car().id + '|'); },
    show(on) {
      open = on;
      section.classList.toggle('on', on);
      cancelAnimationFrame(raf);
      if (on) {
        // start on the selected car
        show(Math.max(0, cars.findIndex((c) => c.id === storage.data.garage.selected)));
        lastT = 0;
        raf = requestAnimationFrame(draw);
      } else {
        frames = null; framesKey = ''; // release the tinted frames (memory)
        for (const id of Object.keys(atlases)) delete atlases[id];
      }
    },
    browse,
    action,
    render,
  };
}
