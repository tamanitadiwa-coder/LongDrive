import type { ConfigContext, ExpoConfig } from 'expo/config';

// LongDrive — Expo configuration (Android first, iOS second; one codebase).
// Static settings live in app.json (EAS writes its project id there).
// This file only adds the values that are computed:
//
// • apiUrl — the existing LongDrive Cloudflare Worker (same API as the browser
//   game). Override for local testing with EXPO_PUBLIC_API_URL.
// • testBuild — shows Settings → Frame rate meter for device testing. Store
//   builds set LONGDRIVE_STORE_BUILD=1 (eas.json "production"), which hides it.
//
// App ID tech.tamany.longdrive (app.json) can change until the first store
// upload; Google Play and the App Store never allow a change after that.
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  extra: {
    ...(config.extra ?? {}),
    apiUrl: process.env.EXPO_PUBLIC_API_URL || 'https://longdrive.tamanitadiwa.workers.dev',
    testBuild: process.env.LONGDRIVE_STORE_BUILD !== '1',
  },
});
