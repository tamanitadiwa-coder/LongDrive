// LongDrive — debug overlay. DEVELOPERS ONLY — never part of the public game.
//
// When it turns on (never on the published game):
//   • local development (localhost / 127.0.0.1): ?debug=1
//   • a development server on your own network (192.168.x.x, 10.x.x.x,
//     172.16–31.x.x, *.local), e.g. an iPhone testing your PC over Wi-Fi:
//     ?debug=<DEV_KEY> (below) in a normal browser tab.
//   • The published site (GitHub Pages or any other public address) has NO
//     way to turn it on: no link, key or setting can show it to a player.
//     It also NEVER runs in a Home Screen app.
// Add &hitbox=1 to outline collision boxes, &seed=N for a repeatable run.
//
// Shows live timing, screen, input, game and storage information so the
// game can be checked on an iPhone without a Mac. It draws nothing on the
// game itself.

import { CONFIG } from '../config.js';

const DEV_KEY = 'tamany-dev'; // not a secret: it only shows timing/state numbers, but it is never typed by accident

export function isDebugEnabled(loc = location, nav = navigator, mm = window.matchMedia) {
  try {
    const v = new URLSearchParams(loc.search).get('debug');
    if (!v) return false;
    const host = loc.hostname;
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
    if (local) return v === '1' || v === DEV_KEY;
    const lan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || /\.local$/.test(host);
    if (!lan) return false; // the public game: impossible to enable
    const standalone = nav.standalone === true || (mm && mm('(display-mode: standalone)').matches);
    return v === DEV_KEY && !standalone;
  } catch (_) {
    return false;
  }
}

export function createDebug({ stage, loop, renderer, state, input, storage, getGame, pad, getSwStatus, getPersist }) {
  const el = document.createElement('pre');
  el.id = 'debug';
  stage.appendChild(el);

  const loadedAt = new Date().toLocaleTimeString();

  // Safe-area insets, measured from a hidden probe element.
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

  const vis = { hiddenCount: 0, lastAutoPause: '—' };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) vis.hiddenCount++;
  });
  state.onChange((next) => {
    if (next === 'paused' && document.hidden) vis.lastAutoPause = new Date().toLocaleTimeString();
  });

  function padLine() {
    if (!pad || !pad.info.supported) return 'controller: not supported by this browser';
    const p = pad.info;
    if (!p.connected) return 'controller: none (press a button to wake it)';
    const name = p.id.length > 26 ? p.id.slice(0, 26) + '…' : p.id;
    return `pad ${name} [${p.mapping}]${p.count > 1 ? ' (' + p.count + ' pads)' : ''}\n    lx ${p.lx.toFixed(2)} ly ${p.ly.toFixed(2)}  held ${p.held || '—'}  last ${p.last}  sent ${p.sent}`;
  }

  function refresh() {
    measureSafe();
    const s = loop.stats;
    const v = renderer.view;
    const d = storage.data;
    const g = getGame();
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const lines = [
      `LongDrive debug  v${CONFIG.version}  loaded ${loadedAt}`,
      `fps ${s.fps}  frame ${s.frameMs.toFixed(1)}ms  work ${s.workMs.toFixed(2)}ms`,
      `view ${v.width}×${v.height}  dpr ${v.dpr}  safe ${safe.t}/${safe.r}/${safe.b}/${safe.l}`,
      `state ${state.current}${g ? '  mode ' + g.mode : ''}`,
    ];
    if (g) {
      lines.push(
        `speed ${(g.speed * 3.6).toFixed(0)} km/h  dist ${Math.floor(g.dist)} m  t ${g.runTime.toFixed(1)}s`,
        `score ${g.scoring.score}  combo ${g.scoring.combo}  near ${g.scoring.nearMisses}`,
        `cars ${g.traffic.cars.length}  spawned ${g.traffic.stats.spawned}  unfair-rejected ${g.traffic.stats.rejectedUnfair}`,
        `zone ${g.env.zoneAt(g.dist)}  scenery ${g.env.objectCount}  seed ${g.seed}`,
        `lane ${g.player.lane}  input latency ${g.player.lastLatency.toFixed(1)}ms`,
        `ghost ${g.ghost.charges}/${g.ghost.capacity}  energy ${g.ghost.energy}/${g.ghost.need}  ${g.ghost.active ? 'ACTIVE ' + g.ghost.left.toFixed(2) + 's' + (g.ghost.grace > 0 ? ' +grace' : '') : 'off'}  earned ${g.ghost.earned} used ${g.ghost.used} full ${g.ghost.wasted}  career ${d.career.score}`,
        `near ${g.lastEncounter ? g.lastEncounter.verdict + ' margin ' + (isFinite(g.lastEncounter.margin) ? Math.round(g.lastEncounter.margin * 1000) + 'ms' : '—') + ' gap ' + g.lastEncounter.gap.toFixed(2) + 'm' : '—'}  (near ${g.encounters.near} close ${g.encounters.close} pass ${g.encounters.pass})`,
      );
    }
    lines.push(
      `swipes L ${input.stats.left} R ${input.stats.right}  taps ${input.stats.taps}  keys ${input.stats.keys}`,
      padLine(),
      `hidden ${vis.hiddenCount}×  auto-paused ${vis.lastAutoPause}`,
      `online ${navigator.onLine}  standalone ${standalone}  cache ${getSwStatus()}`,
      `storage ${storage.available ? 'ok' : 'UNAVAILABLE'}  persist ${getPersist()}  best ${d.best}  runs ${d.stats.runs}`,
    );
    el.textContent = lines.join('\n');
  }
  refresh();
  setInterval(refresh, 250);

  return {
    update() {},
    render() {},
    vis,
    safe,
  };
}
