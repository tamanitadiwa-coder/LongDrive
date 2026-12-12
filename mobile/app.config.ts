import type { ExpoConfig } from 'expo/config';

// LongDrive — Expo configuration (Android first, iOS second; one codebase).
// The browser game in the repository root is separate and unaffected.
//
// Identifiers are PROPOSED and can be changed until the first store upload:
// after that, Google Play and the App Store never allow a change.
const APP_ID = 'tech.tamany.longdrive';

// Online services: the existing LongDrive Cloudflare Worker (same API as the
// browser game). Override for local testing with EXPO_PUBLIC_API_URL.
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://longdrive.tamanitadiwa.workers.dev';

const config: ExpoConfig = {
  name: 'LongDrive',
  slug: 'longdrive',
  scheme: 'longdrive',
  version: '0.1.0',
  platforms: ['android', 'ios'],
  orientation: 'portrait',
  icon: './assets/icons/icon.png',
  userInterfaceStyle: 'dark',
  backgroundColor: '#000000',
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: false,
    requireFullScreen: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: APP_ID,
    adaptiveIcon: { foregroundImage: './assets/icons/adaptive-icon.png', backgroundColor: '#000000' },
    // No permissions are needed: no microphone, location, camera or contacts.
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
  },
  plugins: [
    'expo-router',
    'expo-font',
    'expo-secure-store',
    [
      'expo-splash-screen',
      {
        // Plain black native launch screen: the app then plays the
        // TAMANY.TECH opening itself, on every launch.
        image: './assets/icons/splash-blank.png',
        backgroundColor: '#000000',
        imageWidth: 1,
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: { apiUrl: API_URL },
};

export default config;
