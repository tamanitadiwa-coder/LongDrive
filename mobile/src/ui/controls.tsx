// LongDrive — the few interface pieces every screen shares: menu buttons,
// a screen header with Back, and labels. Minimal, typographic, no cards.
import React from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptics } from '../haptics';
import { caps, colors, fonts } from './theme';

export function MenuButton({ label, onPress, primary = false, disabled = false, style }: {
  label: string; onPress: () => void; primary?: boolean; disabled?: boolean; style?: ViewStyle;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => { haptics.tick(); onPress(); }}
      style={({ pressed }) => [styles.btn, primary && styles.primary, pressed && styles.pressed, disabled && styles.disabled, style]}
    >
      <Text style={[styles.btnText, primary && styles.primaryText]}>{label}</Text>
    </Pressable>
  );
}

export function ScreenHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.head, { paddingTop: insets.top + 8 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={() => { haptics.tick(); router.back(); }} style={styles.back}>
        <Text style={styles.backText}>‹  Back</Text>
      </Pressable>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.right}>{right}</View>
    </View>
  );
}

export function Label({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[styles.label, style]}>{children}</Text>;
}

const styles = StyleSheet.create({
  btn: {
    height: 54, borderRadius: 2, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(169,223,255,0.28)',
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(8,13,24,0.72)',
  },
  primary: { backgroundColor: colors.white, borderColor: colors.white },
  pressed: { opacity: 0.7, transform: [{ scale: 0.985 }] },
  disabled: { opacity: 0.35 },
  btnText: { ...caps(14, 0.24), color: colors.white },
  primaryText: { color: colors.black },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingBottom: 12 },
  back: { width: 84 },
  backText: { fontFamily: fonts.display, fontSize: 15, color: colors.ice },
  title: { flex: 1, textAlign: 'center', ...caps(13, 0.32), color: colors.white },
  right: { width: 84, alignItems: 'flex-end' },
  label: { ...caps(10, 0.3), color: colors.dim },
});
