// LongDrive — the TAMANY.TECH opening. Plays on EVERY launch (also with
// saved progress), with the browser game's timeline:
//   0.00–0.35 s  black
//   0.35–1.10 s  TAMANY.TECH fades in while its letter-spacing settles
//   1.15–1.60 s  POWERED BY rises in above it; the ice line draws under it
//   2.25–2.65 s  the brand fades away
//   2.60–3.20 s  the LongDrive title fades in with the loading line
//   ≥ 3.50 s     once the app is ready: the line fills, the opening fades out
// A tap skips it once POWERED BY TAMANY.TECH has been shown (1.7 s).
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { caps, colors, fonts } from './theme';
import { Wordmark } from './Wordmark';

const SKIP_AFTER_MS = 1700;
const MIN_MS = 3500;
const ease = Easing.bezier(0.2, 0.7, 0.2, 1);

export function Opening({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const name = useSharedValue(0);
  const powered = useSharedValue(0);
  const line = useSharedValue(0);
  const brandOut = useSharedValue(1);
  const title = useSharedValue(0);
  const load = useSharedValue(0);
  const all = useSharedValue(1);
  const [minDone, setMinDone] = useState(false);
  const started = useRef(Date.now());
  const finishing = useRef(false);

  useEffect(() => {
    name.value = withDelay(350, withTiming(1, { duration: 750, easing: ease }));
    powered.value = withDelay(1150, withTiming(1, { duration: 450, easing: Easing.out(Easing.quad) }));
    line.value = withDelay(1150, withTiming(1, { duration: 450, easing: Easing.out(Easing.quad) }));
    brandOut.value = withDelay(2250, withTiming(0, { duration: 400, easing: Easing.in(Easing.quad) }));
    title.value = withDelay(2600, withTiming(1, { duration: 600, easing: Easing.out(Easing.quad) }));
    load.value = withDelay(2600, withTiming(0.85, { duration: 2200, easing: Easing.out(Easing.cubic) }));
    const t = setTimeout(() => setMinDone(true), MIN_MS);
    return () => clearTimeout(t);
  }, [name, powered, line, brandOut, title, load]);

  const finish = (fast: boolean) => {
    if (finishing.current) return;
    finishing.current = true;
    load.value = withTiming(1, { duration: fast ? 120 : 260 });
    all.value = withDelay(fast ? 60 : 240, withTiming(0, { duration: 450 }, (ok) => { if (ok) runOnJS(onDone)(); }));
  };
  useEffect(() => { if (ready && minDone) finish(false); }, [ready, minDone]); // eslint-disable-line react-hooks/exhaustive-deps

  const skip = () => { if (ready && Date.now() - started.current >= SKIP_AFTER_MS) finish(true); };

  const sAll = useAnimatedStyle(() => ({ opacity: all.value }));
  const sBrand = useAnimatedStyle(() => ({ opacity: brandOut.value }));
  const sName = useAnimatedStyle(() => ({ opacity: name.value, letterSpacing: 21 * (0.6 - 0.26 * name.value) }));
  const sPowered = useAnimatedStyle(() => ({ opacity: powered.value * 0.8, transform: [{ translateY: 6 * (1 - powered.value) }] }));
  const sLine = useAnimatedStyle(() => ({ transform: [{ scaleX: line.value }] }));
  const sTitle = useAnimatedStyle(() => ({ opacity: title.value }));
  const sLoad = useAnimatedStyle(() => ({ transform: [{ scaleX: load.value }] }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, sAll]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={skip} accessibilityLabel="Skip the opening" />
      <Animated.View style={[styles.center, sBrand]} pointerEvents="none">
        <Animated.Text style={[styles.powered, sPowered]}>Powered by</Animated.Text>
        <Animated.Text style={[styles.name, sName]}>
          TAMANY<Text style={{ color: colors.ice }}>.</Text>TECH
        </Animated.Text>
        <Animated.View style={[styles.line, sLine]} />
      </Animated.View>
      <Animated.View style={[styles.center, sTitle]} pointerEvents="none">
        <Wordmark size={46} />
        <View style={styles.loadTrack}>
          <Animated.View style={[styles.loadFill, sLoad]} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: colors.black, zIndex: 100, elevation: 100 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  powered: { ...caps(10, 0.42), color: colors.silver, marginBottom: 10 },
  name: { fontFamily: fonts.display, fontSize: 21, color: colors.white, paddingLeft: 7 },
  line: { width: 120, height: 1, backgroundColor: colors.ice, marginTop: 14 },
  loadTrack: { width: 120, height: 2, backgroundColor: 'rgba(169,223,255,0.14)', marginTop: 18, overflow: 'hidden' },
  loadFill: { width: 120, height: 2, backgroundColor: colors.ice, transformOrigin: 'left' },
});
