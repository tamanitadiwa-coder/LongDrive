// LongDrive — Garage: five cars unlocked by career distance, ten paints
// unlocked by career distance (the browser game's rules and numbers).
// Any unlocked paint fits any owned car. Your choice is saved at once.
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSave } from '../src/persistence/SaveProvider';
import { CARS, PAINTS, PAINT_ORDER, km, type PaintKey } from '../src/garage/catalog';
import { Turntable } from '../src/garage/Turntable';
import { haptics } from '../src/haptics';
import { Label, MenuButton, ScreenHeader } from '../src/ui/controls';
import { caps, colors, fonts } from '../src/ui/theme';
import type { CarId, PaintId } from '../src/persistence/save';

export default function Garage() {
  const insets = useSafeAreaInsets();
  const { data, update } = useSave();
  const startIdx = Math.max(0, CARS.findIndex((c) => c.id === data?.garage.selected));
  const [idx, setIdx] = useState(startIdx);
  if (!data) return <View style={styles.root} />;

  const car = CARS[idx];
  const owned = !!data.garage.owned[car.id];
  const paint = (owned ? data.garage.paint[car.id] : car.paint) as PaintKey;
  const selected = data.garage.selected === car.id;
  const driven = data.career.distance;
  const browse = (dir: number) => { haptics.tick(); setIdx((i) => (i + dir + CARS.length) % CARS.length); };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Garage" right={<Text style={styles.count}>{idx + 1}/{CARS.length}</Text>} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        <View style={styles.nameRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous car" hitSlop={12} onPress={() => browse(-1)}><Text style={styles.arrow}>‹</Text></Pressable>
          <View style={{ alignItems: 'center', flex: 1 }}>
            <Text style={styles.name}>{car.name}</Text>
            <Text style={styles.kind}>{car.kind}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Next car" hitSlop={12} onPress={() => browse(1)}><Text style={styles.arrow}>›</Text></Pressable>
        </View>

        <Turntable carId={car.id as 'coupe'} hex={PAINTS[paint].hex} locked={!owned} />

        <View style={styles.pad}>
          <Text style={styles.status}>
            {owned ? (selected ? 'In your garage · driving now' : 'In your garage') : `Unlocks at ${car.unlockKm} km driven · you have ${km(driven)} km`}
          </Text>

          <Label style={{ marginTop: 22 }}>Paint · {PAINTS[paint].name}</Label>
          <View style={styles.swatches}>
            {PAINT_ORDER.map((p) => {
              const have = !!data.garage.paints[p];
              const on = p === paint;
              return (
                <Pressable
                  key={p}
                  accessibilityRole="button"
                  accessibilityLabel={have ? PAINTS[p].name : `${PAINTS[p].name}, unlocks at ${PAINTS[p].unlockKm} km`}
                  disabled={!owned || !have}
                  onPress={() => { haptics.tick(); update((d) => { d.garage.paint[car.id] = p as PaintId; }); }}
                  style={styles.swatchBox}
                >
                  <View style={[styles.swatch, { backgroundColor: PAINTS[p].hex }, on && styles.swatchOn, !have && styles.swatchLocked]} />
                  {!have && <Text style={styles.swatchKm}>{PAINTS[p].unlockKm} km</Text>}
                </Pressable>
              );
            })}
          </View>

          <View style={{ marginTop: 26 }}>
            {owned ? (
              <MenuButton
                label={selected ? 'Selected' : 'Drive this car'}
                primary={!selected}
                disabled={selected}
                onPress={() => update((d) => { d.garage.selected = car.id as CarId; })}
              />
            ) : (
              <MenuButton label={`Locked · ${car.unlockKm} km`} disabled onPress={() => {}} />
            )}
          </View>
          <Text style={styles.note}>Cars and paints unlock by the total distance you drive, and stay yours.</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.black },
  count: { ...caps(10, 0.3), color: colors.dim },
  nameRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, marginTop: 6 },
  arrow: { fontFamily: fonts.display, fontSize: 40, color: colors.ice, paddingHorizontal: 8 },
  name: { fontFamily: fonts.wordmark, fontSize: 34, color: colors.white },
  kind: { ...caps(10, 0.32), color: colors.silver, marginTop: 2 },
  pad: { paddingHorizontal: 24 },
  status: { fontFamily: fonts.display, fontSize: 13, color: colors.ice, textAlign: 'center' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 12 },
  swatchBox: { alignItems: 'center', width: 44 },
  swatch: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  swatchOn: { borderWidth: 2, borderColor: colors.ice, transform: [{ scale: 1.08 }] },
  swatchLocked: { opacity: 0.22 },
  swatchKm: { ...caps(8, 0.12), color: colors.dim, marginTop: 4 },
  note: { fontFamily: fonts.display, fontSize: 12, color: colors.dim, textAlign: 'center', marginTop: 16 },
});
