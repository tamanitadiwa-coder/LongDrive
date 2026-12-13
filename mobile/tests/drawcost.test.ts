// How much drawing one frame asks for, in heavy late-game traffic. Not a
// speed test (that needs a phone) — it guards against the per-frame draw
// list silently growing, which is the main cost on the JavaScript thread.
import { Skia } from '@shopify/react-native-skia';
import { createGame } from '../src/engine/game';
import { createGameScene } from '../src/render/scene';
import { artFor, playerFor } from './art';

test('one heavy-traffic frame stays within its drawing budget', () => {
  const g = createGame();
  const scene = createGameScene(g);
  scene.resize(390, 844);
  scene.setArt(artFor(95) as never);
  scene.setPlayer(playerFor(95) as never);
  g.attract(7);
  g.startRun(77, 'bench');
  for (let i = 0; i < 60 * 200; i++) {
    if (!g.ghost.active) { g.ghost.charges = 1; g.ghost.relock = 0; g.activateGhost(); }
    g.update(1 / 60, null);
  }
  const counts: Record<string, number> = {};
  const real = Skia.Surface.Make(390, 844)!.getCanvas();
  const canvas = new Proxy(real, {
    get(t, k) {
      const v = (t as unknown as Record<string | symbol, unknown>)[k];
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => { counts[String(k)] = (counts[String(k)] ?? 0) + 1; return (v as (...x: unknown[]) => unknown).apply(t, a); };
    },
  });
  scene.render(canvas, 1);
  const draws = Object.entries(counts).filter(([k]) => k.startsWith('draw')).reduce((n, [, c]) => n + c, 0);
  // eslint-disable-next-line no-console
  console.log(`cars ${g.traffic.cars.length} · draw calls ${draws} · ${JSON.stringify(counts)}`);
  expect(draws).toBeLessThan(450);
});
