// LongDrive — the live driving view. A fixed 60 Hz simulation step
// (same clock as the browser game) runs on the JavaScript thread; each
// display frame is recorded as one Skia Picture (immediate mode) and
// handed to the canvas through a Reanimated shared value, so React does
// not re-render during play.
import React, { useEffect, useRef, useState } from 'react';
import { PixelRatio, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Canvas, Picture, Skia, type SkPicture } from '@shopify/react-native-skia';
import { useSharedValue } from 'react-native-reanimated';
import { CONFIG, GARAGE } from '../engine/config.generated';
import { createStepClock } from '../engine/loop';
import { createDriveScene, type DriveFrame } from './scene';
import { carSprite, type VehicleType } from './sprites';

export interface DriveSim {
  /** Advance one fixed step of `dt` seconds. */
  step(dt: number): void;
  /** Blended drawing state for the current frame. */
  frame(alpha: number, out: DriveFrame): void;
}

interface Props {
  sim: DriveSim;
  carId: string;
  paintHex: string;
  paused?: boolean;
  style?: object;
}

export function DriveCanvas({ sim, carId, paintHex, paused = false, style }: Props) {
  const picture = useSharedValue<SkPicture>(Skia.PictureRecorder().finishRecordingAsPicture());
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const scene = useRef(createDriveScene()).current;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  // Car sprite in the chosen paint, at the browser game's resolution rule.
  useEffect(() => {
    if (!size) return;
    let live = true;
    const car = GARAGE.cars.find((c) => c.id === carId) ?? GARAGE.cars[0];
    const res = Math.max(40, Math.min(100, scene.view.pxPerM * PixelRatio.get() * 1.15));
    carSprite(car.sprite as VehicleType, paintHex, res)
      .then((s) => { if (live) scene.setCar(s); })
      .catch(() => {});
    return () => { live = false; };
  }, [carId, paintHex, size, scene]);

  useEffect(() => {
    if (!size) return;
    scene.resize(size.w, size.h);
    const clock = createStepClock(CONFIG.loop.stepHz, CONFIG.loop.maxFrameSec, CONFIG.loop.maxStepsPerFrame);
    const f: DriveFrame = { dist: 0, lat: 0, tilt: 0, speed: 0, time: 0, mode: 'attract', carLength: 4.56 };
    const bounds = Skia.XYWHRect(0, 0, size.w, size.h);
    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const alpha = pausedRef.current ? (clock.reset(), 0) : clock.frame(now, (dt) => sim.step(dt));
      sim.frame(alpha, f);
      const rec = Skia.PictureRecorder();
      scene.render(rec.beginRecording(bounds), f);
      picture.value = rec.finishRecordingAsPicture();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [size, sim, scene, picture]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) setSize({ w: width, h: height });
  };

  return (
    <View style={[StyleSheet.absoluteFill, style]} onLayout={onLayout} pointerEvents="none">
      {size && (
        <Canvas style={StyleSheet.absoluteFill}>
          <Picture picture={picture} />
        </Canvas>
      )}
    </View>
  );
}
