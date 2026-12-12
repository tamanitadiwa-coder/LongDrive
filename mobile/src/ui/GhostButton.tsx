// LongDrive — the Ghost button (bottom right, as in the browser game): the
// ring fills with genuine near misses toward the next charge (3, then one
// more after each charge used), the count shows charges / storage, and the
// ring drains while Ghost is active. Tap to use a charge.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Canvas, Group, Path, Skia } from '@shopify/react-native-skia';
import { caps, colors } from './theme';

export interface GhostView { charges: number; capacity: number; energy: number; need: number; active: boolean; left: number; relock: boolean }

const SIZE = 66;
const R = 29;
function arc(frac: number) {
  const p = Skia.PathBuilder.Make();
  const f = Math.max(0, Math.min(1, frac));
  if (f > 0) p.addArc(Skia.XYWHRect(SIZE / 2 - R, SIZE / 2 - R, R * 2, R * 2), -90, 360 * f);
  return p.detach();
}
const TRACK = arc(1);
// The browser game's Ghost glyph (three rising chevrons), 24-unit grid → 26 px, centred.
const GLYPH = ['M12 2.5 19 9.5h-4.2L12 6.7 9.2 9.5H5z', 'M12 9 19 16h-4.2L12 13.2 9.2 16H5z', 'M12 15.5 19 22.5h-4.2L12 19.7 9.2 22.5H5z']
  .map((d) => Skia.Path.MakeFromSVGString(d)!);
const GLYPH_ALPHA = [1, 0.55, 0.25];
const G_SCALE = 26 / 24, G_OFF = (SIZE - 26) / 2;

export function GhostButton({ g, onPress }: { g: GhostView; onPress: () => void }) {
  const ready = g.charges > 0 && !g.active && !g.relock;
  const frac = g.active ? g.left : g.energy / g.need;
  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <Pressable accessibilityRole="button" accessibilityLabel={`Ghost, ${g.charges} of ${g.capacity}`} onPressIn={onPress} hitSlop={10}
        style={[styles.btn, ready && styles.ready, g.active && styles.active]}>
        <Canvas style={StyleSheet.absoluteFill}>
          <Path path={TRACK} style="stroke" strokeWidth={3} color="rgba(169,223,255,0.16)" />
          <Path path={arc(frac)} style="stroke" strokeWidth={3} strokeCap="round" color={g.active ? colors.ghost : colors.ice} />
          <Group transform={[{ translateX: G_OFF }, { translateY: G_OFF }, { scale: G_SCALE }]}>
            {GLYPH.map((p, i) => <Path key={i} path={p} color={ready || g.active ? colors.ghost : colors.dim} opacity={GLYPH_ALPHA[i]} />)}
          </Group>
        </Canvas>
      </Pressable>
      <Text style={styles.label}>Ghost <Text style={styles.count}>{g.charges}</Text>/{g.capacity}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  btn: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, backgroundColor: 'rgba(8,13,24,0.72)', alignItems: 'center', justifyContent: 'center' },
  ready: { backgroundColor: 'rgba(111,227,255,0.14)' },
  active: { backgroundColor: 'rgba(111,227,255,0.24)' },
  label: { ...caps(9, 0.26), color: colors.silver, marginTop: 6 },
  count: { color: colors.white },
});
