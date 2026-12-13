// LongDrive — Settings. Only settings that already work are shown:
// sound and music arrive with the audio port, accounts with the online
// systems (Phase 2D).
import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSave } from '../src/persistence/SaveProvider';
import { haptics, setHapticsEnabled } from '../src/haptics';
import { Label, ScreenHeader } from '../src/ui/controls';
import { colors, fonts } from '../src/ui/theme';
import { PERF_METER_AVAILABLE } from '../src/ui/PerfMeter';

const BROWSER_GAME = 'https://tamanitadiwa-coder.github.io/LongDrive/';

export default function Settings() {
  const insets = useSafeAreaInsets();
  const { data, update } = useSave();
  if (!data) return <View style={styles.root} />;
  return (
    <View style={styles.root}>
      <ScreenHeader title="Settings" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: insets.bottom + 24 }}>
        <Label style={styles.section}>Feel</Label>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>Vibration</Text>
            <Text style={styles.rowNote}>A light tap when you change lane, a firmer one at the road edge.</Text>
          </View>
          <Switch
            value={data.settings.haptics}
            onValueChange={(on) => {
              setHapticsEnabled(on);
              update((d) => { d.settings.haptics = on; });
              if (on) haptics.confirm();
            }}
            trackColor={{ false: '#1a2233', true: colors.cyan }}
            thumbColor={colors.white}
          />
        </View>

        {PERF_METER_AVAILABLE && (
          <>
            <Label style={styles.section}>Device testing</Label>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>Frame rate meter</Text>
                <Text style={styles.rowNote}>Shows frames per second and frame time during play. Test builds only.</Text>
              </View>
              <Switch
                value={data.settings.perfMeter}
                onValueChange={(on) => update((d) => { d.settings.perfMeter = on; })}
                trackColor={{ false: '#1a2233', true: colors.cyan }}
                thumbColor={colors.white}
              />
            </View>
          </>
        )}

        <Label style={styles.section}>Controls</Label>
        <Text style={styles.body}>Swipe left or right anywhere on the road to change lane. One swipe, one lane.</Text>

        <Label style={styles.section}>About</Label>
        <Text style={styles.body}>LongDrive {Constants.expoConfig?.version} for Android and iOS, by TAMANY.TECH.</Text>
        <Pressable accessibilityRole="link" onPress={() => Linking.openURL(BROWSER_GAME).catch(() => {})} style={styles.link}>
          <Text style={styles.linkText}>Play the browser version ›</Text>
        </Pressable>
        <Text style={styles.small}>Typeface: Saira, SIL Open Font License 1.1.</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.black },
  section: { marginTop: 26, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 6 },
  rowTitle: { fontFamily: fonts.display, fontSize: 16, color: colors.white },
  rowNote: { fontFamily: fonts.display, fontSize: 12, color: colors.dim, marginTop: 3 },
  body: { fontFamily: fonts.display, fontSize: 14, color: colors.silver, lineHeight: 21 },
  link: { marginTop: 12 },
  linkText: { fontFamily: fonts.display, fontSize: 14, color: colors.ice },
  small: { fontFamily: fonts.display, fontSize: 11, color: colors.faint, marginTop: 18 },
});
