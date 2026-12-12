// LongDrive — main menu: Play, Garage, Ranking, Settings, over the road
// with your selected car cruising (the browser game's attract mode: the
// real game world, no traffic).
import React, { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GameCanvas } from '../src/render/GameCanvas';
import { createGame } from '../src/engine/game';
import { useSave } from '../src/persistence/SaveProvider';
import { selectedLook, km } from '../src/garage/catalog';
import { MenuButton, Label } from '../src/ui/controls';
import { Wordmark } from '../src/ui/Wordmark';
import { caps, colors, fonts } from '../src/ui/theme';

export default function Menu() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data } = useSave();
  const look = selectedLook(data);
  const game = useMemo(() => createGame(), []);
  const onReady = useCallback(() => { if (!game.built) game.attract(7); }, [game]);
  const best = data?.best ?? 0;
  const bestKm = data?.records.bestDistance ?? 0;

  return (
    <View style={styles.root}>
      <GameCanvas game={game} lanes={null} carId={look.car.id} paintHex={look.hex} onReady={onReady} />
      <View style={styles.shadeTop} pointerEvents="none" />
      <View style={styles.shadeBottom} pointerEvents="none" />
      <View style={[styles.top, { paddingTop: insets.top + 56 }]} pointerEvents="none">
        <Wordmark size={50} />
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 28 }]}>
        <View style={styles.stats}>
          <View>
            <Label>Best score</Label>
            <Text style={styles.stat}>{best > 0 ? best.toLocaleString() : '—'}</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Label>Best run</Label>
            <Text style={styles.stat}>{bestKm > 0 ? `${km(bestKm)} km` : '—'}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Label>Car</Label>
            <Text style={styles.stat}>{look.car.name}</Text>
          </View>
        </View>
        <MenuButton label="Play" primary onPress={() => router.push('/play')} />
        <View style={styles.row}>
          <MenuButton label="Garage" onPress={() => router.push('/garage')} style={styles.half} />
          <MenuButton label="Ranking" onPress={() => router.push('/ranking')} style={styles.half} />
        </View>
        <MenuButton label="Settings" onPress={() => router.push('/settings')} />
        <Text style={styles.foot}>LongDrive {Constants.expoConfig?.version ?? ''} · TAMANY.TECH</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.black },
  shadeTop: { position: 'absolute', left: 0, right: 0, top: 0, height: '30%', backgroundColor: 'rgba(0,0,0,0.5)' },
  shadeBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '46%', backgroundColor: 'rgba(0,0,0,0.62)' },
  top: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  bottom: { position: 'absolute', left: 24, right: 24, bottom: 0, gap: 12 },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  stat: { fontFamily: fonts.display, fontSize: 17, color: colors.white, marginTop: 2 },
  row: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  foot: { ...caps(9, 0.3), color: colors.faint, textAlign: 'center', marginTop: 8 },
});
