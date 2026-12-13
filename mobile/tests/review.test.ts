// Visual review: renders the main gameplay scenes at real phone resolution
// (390 × 844 points at 3× = 1170 × 2532 pixels) with the real art, for
// side-by-side review against the graphical quality checklist
// (VISUAL-QUALITY.md). Writes PNGs only when LONGDRIVE_REVIEW_OUT is set.
import fs from 'fs';
import path from 'path';
import { Skia } from '@shopify/react-native-skia';
import { createGame, type Game } from '../src/engine/game';
import { createGameScene } from '../src/render/scene';
import { CONFIG } from '../src/engine/config.generated';
import { artFor, playerFor } from './art';

const OUT = process.env.LONGDRIVE_REVIEW_OUT;
const W = 390, H = 844, DPR = 3;
const RES = Math.round(Math.max(40, Math.min(Number(process.env.LONGDRIVE_RES_CAP || 100), ((CONFIG.view.laneScreen * W) / CONFIG.view.laneWidth) * DPR * 1.15)));

function shot(name: string, setup: (g: Game) => void) {
  const g = createGame();
  const scene = createGameScene(g);
  scene.resize(W, H);
  scene.setArt(artFor(RES) as never);
  scene.setPlayer(playerFor(RES) as never);
  g.attract(7);
  setup(g);
  const surface = Skia.Surface.Make(W * DPR, H * DPR)!;
  const c = surface.getCanvas();
  c.scale(DPR, DPR);
  scene.render(c, 1);
  surface.flush();
  if (OUT) fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(surface.makeImageSnapshot().encodeToBase64(), 'base64'));
  return g;
}
const run = (g: Game, seconds: number, ghost = true) => {
  g.startRun(4242, 'review');
  for (let i = 0; i < seconds * 60 && g.mode === 'run'; i++) {
    if (ghost && !g.ghost.active) { g.ghost.charges = 1; g.ghost.relock = 0; g.activateGhost(); }
    g.update(1 / 60, null);
  }
  if (ghost) { for (let i = 0; i < 160 && g.ghost.active; i++) { g.ghost.left = 0; g.update(1 / 60, null); } g.ghost.burst = g.ghost.endBurst = 0; }
};
const toZone = (g: Game, zone: string) => {
  for (let i = 0; i < 60 * 400 && g.env.zoneAt(g.dist + 40) !== zone; i++) g.update(1 / 60, null);
  for (let i = 0; i < 60 * 3; i++) g.update(1 / 60, null);
};

test('review renders', () => {
  shot('01-menu-coast', (g) => { for (let i = 0; i < 120; i++) g.update(1 / 60, null); });
  shot('02-zone-cliffs', (g) => toZone(g, 'cliffs'));
  shot('03-zone-forest', (g) => toZone(g, 'forest'));
  shot('04-zone-bridge', (g) => toZone(g, 'bridge'));
  shot('05-run-early', (g) => run(g, 8, false));
  shot('06-run-heavy', (g) => run(g, 200));
  shot('07-near-miss', (g) => { run(g, 60); g.nearFlash = 0.85; g.nearSide = -1; });
  shot('08-ghost', (g) => { run(g, 60); g.ghost.charges = 1; g.ghost.relock = 0; g.activateGhost(); for (let i = 0; i < 12; i++) g.update(1 / 60, null); });
  shot('09-crash', (g) => {
    g.startRun(4242, 'review');
    for (let i = 0; i < 60 * 120 && g.mode === 'run'; i++) g.update(1 / 60, null);
    for (let i = 0; i < 8; i++) g.update(1 / 60, null);
  });
  expect(RES).toBeGreaterThan(40);
});
