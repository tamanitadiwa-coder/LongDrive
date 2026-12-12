// LongDrive — the game screen (Phase 2A foundation): the real road, your
// car in its paint, the real speed curve (108 → 209 km/h) and touch
// steering with the browser game's swipe rules and lane buffer. Traffic,
// crashes, near misses, score and Ghost are ported in Phase 2B/2C — until
// then this screen says so instead of pretending.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeOut } from 'react-native-reanimated';
import { DriveCanvas } from '../src/render/DriveCanvas';
import { createDrive } from '../src/engine/drive';
import { createLaneQueue } from '../src/input/lanes';
import { useSwipe } from '../src/input/useSwipe';
import { useSave } from '../src/persistence/SaveProvider';
import { selectedLook } from '../src/garage/catalog';
import { haptics } from '../src/haptics';
import { MenuButton } from '../src/ui/controls';
import { caps, colors, fonts } from '../src/ui/theme';

export default function Play() {
  useKeepAwake();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data } = useSave();
  const look = selectedLook(data);
  const lanes = useRef(createLaneQueue()).current;
  const sim = useMemo(() => {
    const d = createDrive('run', lanes, look.car);
    d.player.onSteer = (_dir, moved) => (moved ? haptics.steer() : haptics.bump());
    return d;
  }, [lanes, look.car]);
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({ km: '0.00', kmh: 108 });
  const [intro, setIntro] = useState(true);

  // HUD: a few times a second is plenty (the road itself is drawn every frame).
  useEffect(() => {
    const t = setInterval(() => setHud({ km: (sim.dist / 1000).toFixed(2), kmh: Math.round(sim.speed * 3.6) }), 150);
    const i = setTimeout(() => setIntro(false), 4200);
    return () => { clearInterval(t); clearTimeout(i); };
  }, [sim]);

  // Android back button pauses first, like the browser game's Esc.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPaused((p) => !p);
      return true;
    });
    return () => sub.remove();
  }, []);

  const onLane = useCallback((dir: 'left' | 'right') => { if (!paused) lanes.push(dir); }, [lanes, paused]);
  const touch = useSwipe(onLane);

  return (
    <View style={styles.root}>
      <DriveCanvas sim={sim} carId={look.car.id} paintHex={look.hex} paused={paused} />
      <View style={StyleSheet.absoluteFill} {...touch} />

      <View style={[styles.hud, { paddingTop: insets.top + 10 }]} pointerEvents="box-none">
        <View>
          <Text style={styles.hudBig}>{hud.km}<Text style={styles.hudUnit}> km</Text></Text>
          <Text style={styles.hudSmall}>{hud.kmh} km/h</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Pause" hitSlop={14} onPress={() => { haptics.tick(); setPaused(true); }} style={styles.pauseBtn}>
          <View style={styles.bar} /><View style={styles.bar} />
        </Pressable>
      </View>

      {intro && !paused && (
        <Animated.View exiting={FadeOut.duration(400)} style={[styles.intro, { bottom: insets.bottom + 40 }]} pointerEvents="none">
          <Text style={styles.introTitle}>Swipe left or right to change lane</Text>
          <Text style={styles.introNote}>Driving preview · traffic, score and Ghost arrive in the next build</Text>
        </Animated.View>
      )}

      {paused && (
        <View style={styles.pause}>
          <Text style={styles.pauseTitle}>Paused</Text>
          <View style={styles.pauseBtns}>
            <MenuButton label="Resume" primary onPress={() => setPaused(false)} />
            <MenuButton label="Main menu" onPress={() => router.back()} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.black },
  hud: { position: 'absolute', left: 20, right: 20, top: 0, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  hudBig: { fontFamily: fonts.wordmark, fontSize: 30, color: colors.white },
  hudUnit: { fontFamily: fonts.display, fontSize: 14, color: colors.silver },
  hudSmall: { ...caps(10, 0.28), color: colors.ice, marginTop: 2 },
  pauseBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(8,13,24,0.7)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  bar: { width: 3, height: 13, backgroundColor: colors.white, borderRadius: 1 },
  intro: { position: 'absolute', left: 24, right: 24, alignItems: 'center' },
  introTitle: { ...caps(12, 0.2), color: colors.white, textAlign: 'center' },
  introNote: { fontFamily: fonts.display, fontSize: 12, color: colors.dim, marginTop: 8, textAlign: 'center' },
  pause: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.78)', justifyContent: 'center', paddingHorizontal: 32 },
  pauseTitle: { fontFamily: fonts.wordmark, fontSize: 38, color: colors.white, textAlign: 'center', marginBottom: 28 },
  pauseBtns: { gap: 12 },
});
