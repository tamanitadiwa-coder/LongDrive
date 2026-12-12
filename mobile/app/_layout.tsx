// LongDrive — app shell: fonts, save, navigation and the TAMANY.TECH
// opening on top of everything, on every launch.
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { useFonts } from 'expo-font';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SaveProvider, useSave } from '../src/persistence/SaveProvider';
import { setHapticsEnabled } from '../src/haptics';
import { Opening } from '../src/ui/Opening';
import { colors } from '../src/ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});
SystemUI.setBackgroundColorAsync(colors.black).catch(() => {});

// Once per app launch (a process), never remembered in storage.
let openingPlayed = false;

function Shell() {
  const { data } = useSave();
  const [opening, setOpening] = useState(!openingPlayed);
  useEffect(() => { if (data) setHapticsEnabled(data.settings.haptics); }, [data]);
  return (
    <View style={styles.root}>
      <Stack screenOptions={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: colors.black } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="play" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="garage" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="ranking" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="settings" options={{ animation: 'slide_from_right' }} />
      </Stack>
      {opening && <Opening ready={!!data} onDone={() => { openingPlayed = true; setOpening(false); }} />}
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    'Saira-SemiBold': require('../assets/fonts/Saira_600SemiBold.ttf'),
    'Saira-ExtraBoldItalic': require('../assets/fonts/Saira_800ExtraBold_Italic.ttf'),
  });
  const ready = fontsLoaded || !!fontError;
  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <SaveProvider>
          <StatusBar style="light" />
          <Shell />
        </SaveProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.black } });
