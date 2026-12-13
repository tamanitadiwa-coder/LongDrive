// LongDrive — the garage showroom: the selected car on a slow turntable
// (24 pre-rendered views, painted in your colour), drag to turn it, a flick
// keeps it spinning, then the slow showroom spin eases back in. Same
// behaviour and constants as the browser game's garage (js/ui/garage.js).
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { Canvas, Group, Image, LinearGradient, Mask, Oval, RadialGradient, Rect, vec, type SkImage } from '@shopify/react-native-skia';
import { turntable, type TurntableMeta, GARAGE_SHEETS } from '../render/sprites';

const TAU = Math.PI * 2;
const SPIN_SEC = 18;

export function Turntable({ carId, hex, locked }: { carId: keyof typeof GARAGE_SHEETS; hex: string; locked: boolean }) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [art, setArt] = useState<{ frames: SkImage[]; meta: TurntableMeta } | null>(null);
  const [frame, setFrame] = useState(0);
  const st = useRef({ angle: 0, vel: 0, idle: 99, drag: null as null | { x: number; a: number; lx: number; lt: number; v: number } });

  useEffect(() => {
    let live = true;
    // keep showing the current car until the new look is painted (no blank flash)
    turntable(carId, hex, locked).then((a) => { if (live) setArt(a); }).catch(() => {});
    return () => { live = false; };
  }, [carId, hex, locked]);

  useEffect(() => {
    let raf = 0, last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
      last = t;
      const s = st.current;
      if (!s.drag) {
        s.angle += s.vel * dt;
        s.vel *= Math.exp(-dt * 2.6);
        if (Math.abs(s.vel) < 0.02) s.vel = 0;
        s.idle += dt;
        const auto = Math.min(1, Math.max(0, (s.idle - 1.6) / 1.4));
        s.angle += (auto * dt * TAU) / SPIN_SEC;
      }
      const n = art?.frames.length ?? 24;
      const f = Math.floor((((s.angle / TAU) * n) % n + n) % n) % n;
      setFrame((old) => (old === f ? old : f));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [art]);

  const k = () => (TAU * 0.9) / Math.max(1, size.w);
  const touch = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderTerminationRequest: () => false,
    onResponderGrant: (e: GestureResponderEvent) => {
      const x = e.nativeEvent.pageX;
      st.current.drag = { x, a: st.current.angle, lx: x, lt: performance.now(), v: 0 };
      st.current.vel = 0;
      st.current.idle = 0;
    },
    onResponderMove: (e: GestureResponderEvent) => {
      const d = st.current.drag;
      if (!d) return;
      const x = e.nativeEvent.pageX;
      st.current.angle = d.a - (x - d.x) * k();
      const now = performance.now(), dtm = Math.max(1, now - d.lt);
      d.v = (-(x - d.lx) * k()) / (dtm / 1000);
      d.lx = x; d.lt = now;
    },
    onResponderRelease: () => {
      const d = st.current.drag;
      if (d && performance.now() - d.lt < 80) st.current.vel = Math.max(-9, Math.min(9, d.v || 0));
      st.current.drag = null;
      st.current.idle = 0;
    },
  };

  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  const { w: W, h: H } = size;
  let body: React.ReactNode = null;
  if (art && W > 0 && art.frames[frame]) {
    const g = art.meta;
    const scale = Math.min((W * 0.94) / g.fw, (H * 0.92) / g.fh);
    const dw = g.fw * scale, dh = g.fh * scale;
    const x = (W - dw) / 2;
    const y = H * 0.62 - g.ay * scale;
    const gy = y + g.ay * scale;
    const img = art.frames[frame];
    const horizon = gy - dh * 0.42;
    body = (
      <>
        {/* showroom: a midnight floor fading to black, and a soft overhead light */}
        <Rect x={0} y={horizon} width={W} height={H - horizon}>
          <LinearGradient start={vec(0, horizon)} end={vec(0, H)} colors={['rgba(8,13,24,0)', 'rgba(8,13,24,0.95)', 'rgba(0,0,0,1)']} positions={[0, 0.45, 1]} />
        </Rect>
        <Rect x={0} y={horizon - 0.5} width={W} height={1}>
          <LinearGradient start={vec(0, 0)} end={vec(W, 0)} colors={['rgba(169,223,255,0)', 'rgba(169,223,255,0.16)', 'rgba(169,223,255,0)']} />
        </Rect>
        <Rect x={0} y={0} width={W} height={H}>
          <RadialGradient c={vec(W / 2, y + dh * 0.4)} r={dw * 0.7} colors={['rgba(169,223,255,0.05)', 'rgba(169,223,255,0)']} />
        </Rect>
        {/* soft pool of light under the car, ice at the centre */}
        <Oval x={W / 2 - dw * 0.62} y={gy - dw * 0.124} width={dw * 1.24} height={dw * 0.248}>
          <RadialGradient c={vec(W / 2, gy)} r={dw * 0.62} colors={['rgba(111,227,255,0.13)', 'rgba(29,45,85,0.16)', 'rgba(0,0,0,0)']} positions={[0, 0.45, 1]} />
        </Oval>
        {/* faint reflection in the polished floor */}
        <Mask mask={<Rect x={0} y={gy} width={W} height={dh * 0.55}><LinearGradient start={vec(0, gy)} end={vec(0, gy + dh * 0.55)} colors={['rgba(0,0,0,0.20)', 'rgba(0,0,0,0)']} /></Rect>}>
          <Group transform={[{ translateY: 2 * gy }, { scaleY: -1 }]}>
            <Image image={img} x={x} y={y} width={dw} height={dh} />
          </Group>
        </Mask>
        <Image image={img} x={x} y={y} width={dw} height={dh} />
      </>
    );
  }
  return (
    <View style={styles.box} onLayout={onLayout} {...touch} accessibilityLabel="Drag to turn the car">
      <Canvas style={StyleSheet.absoluteFill}>{body}</Canvas>
    </View>
  );
}

const styles = StyleSheet.create({ box: { width: '100%', aspectRatio: 1.35 } });
