// LongDrive — the live game view. The simulation advances in fixed 1/60 s
// steps on the JavaScript thread (the browser game's clock rules); each
// display frame is recorded as one Skia Picture and handed to the canvas
// through a Reanimated shared value, so React does not re-render during play.
import React, { useEffect, useRef, useState } from 'react';
import { PixelRatio, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Canvas, Picture, Skia, type SkPicture } from '@shopify/react-native-skia';
import { useSharedValue } from 'react-native-reanimated';
import { CONFIG, GARAGE } from '../engine/config.generated';
import { createStepClock } from '../engine/loop';
import type { Game } from '../engine/game';
import type { LaneSource } from '../engine/player';
import { createGameScene } from './scene';
import { gameArt, playerArt } from './assets';
import type { VehicleType } from './sprites';
import { recordFrame } from '../perf';

interface Props {
  game: Game;
  lanes: LaneSource | null;
  carId: string;
  paintHex: string;
  paused?: boolean;
  /** Called once the view has its size (the game can start then). */
  onReady?: () => void;
  /** Called after every simulation frame (read game state for the HUD here). */
  onFrame?: () => void;
}

export function GameCanvas({ game, lanes, carId, paintHex, paused = false, onReady, onFrame }: Props) {
  const picture = useSharedValue<SkPicture>(Skia.PictureRecorder().finishRecordingAsPicture());
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const scene = useRef(createGameScene(game)).current;
  const live = useRef({ paused, lanes, onFrame });
  live.current = { paused, lanes, onFrame };

  // sprites at the browser game's resolution rule (on-screen pixels per metre × 1.15),
  // up to 150: the app's car art is rendered at 150 px per metre, so sharp phones get sharp cars
  const res = size ? Math.round(Math.max(40, Math.min(150, ((CONFIG.view.laneScreen * size.w) / CONFIG.view.laneWidth) * PixelRatio.get() * 1.15))) : 0;

  useEffect(() => {
    if (!res) return;
    let on = true;
    gameArt(res).then((a) => { if (on) scene.setArt(a); }).catch(() => {});
    return () => { on = false; };
  }, [res, scene]);

  useEffect(() => {
    if (!res) return;
    let on = true;
    const car = GARAGE.cars.find((c) => c.id === carId) ?? GARAGE.cars[0];
    game.setPlayerCar(car);
    playerArt(car.sprite as VehicleType, paintHex, res).then((p) => { if (on) scene.setPlayer(p); }).catch(() => {});
    return () => { on = false; };
  }, [carId, paintHex, res, game, scene]);

  useEffect(() => {
    if (!size) return;
    scene.resize(size.w, size.h);
    onReady?.();
    const clock = createStepClock(CONFIG.loop.stepHz, CONFIG.loop.maxFrameSec, CONFIG.loop.maxStepsPerFrame);
    const bounds = Skia.XYWHRect(0, 0, size.w, size.h);
    let raf = 0;
    let alpha = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const t0 = performance.now();
      const l = live.current;
      if (l.paused) clock.reset();
      else alpha = clock.frame(now, (dt) => game.update(dt, l.lanes));
      const rec = Skia.PictureRecorder();
      scene.render(rec.beginRecording(bounds), alpha);
      picture.value = rec.finishRecordingAsPicture();
      recordFrame(now, performance.now() - t0, game.traffic.cars.length);
      l.onFrame?.();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [size, game, scene, picture]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0 && (!size || size.w !== width || size.h !== height)) setSize({ w: width, h: height });
  };

  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="none">
      {size && (
        <Canvas style={StyleSheet.absoluteFill}>
          <Picture picture={picture} />
        </Canvas>
      )}
    </View>
  );
}
