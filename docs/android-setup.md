# OKey Android App Setup (Capacitor)

OKey's Android app wraps the built PWA (`dist/pwa`) using Capacitor.
The app config (`capacitor.config.json`), mobile safe-area CSS, hardware Back
button bridge, and deep-link parser (`src/pwa/lib/native-bridge.js`) are
already prepared in this repo.

## Current status (2026-12-23)

- `@capacitor/core`, `@capacitor/app`, `@capacitor/cli`, and `@capacitor/android` are installed.
- `android/` is scaffolded and synced with `dist/pwa` (`node scripts/setup-android.mjs` shows `7/7 ok`).
- `android/app/src/main/AndroidManifest.xml` includes the `okey://` deep-link intent filter and `android:allowBackup="false"`.
- `android/app/build.gradle` sets `versionName "2.3.0"`.
- Custom OKey launcher icons and splash screens (26 PNGs from `assets/okey-orb.svg`, `#F5F5F7` background) are in `android/app/src/main/res/`.
- `android/gradle/wrapper/gradle-wrapper.properties` uses `gradle-8.14.3-bin.zip` (requires JDK 17 to 24; Gradle 8.14.3 fails on JDK 25).
- Debug APK builds cleanly to `android/app/build/outputs/apk/debug/app-debug.apk` (6.3 MB, gitignored).
- Release signing keys (`*.jks` / `*.keystore`) must live only outside git.

## Steps on your personal PC

1. Check what is installed:
   `node scripts/setup-android.mjs`
2. Rebuild and sync after PWA changes:
   `npm run build:pwa && npx cap sync android`
3. Build a debug APK for sideload testing (use JDK 17 to 24):
   `JAVA_HOME=/path/to/jdk21 android/gradlew -p android assembleDebug`
   Output: `android/app/build/outputs/apk/debug/app-debug.apk`
4. Sideload and test using [HANDOFF.md](../HANDOFF.md) Section B.
5. For Play Store release, create a keystore outside git and build an AAB:
   `cd android && ./gradlew bundleRelease`

## Optional native plugins (later)

- Keystore session-key storage: implement `Capacitor.Plugins.OKeyKeystore`
  with `get`, `set`, and `remove` methods. `selectSecureStorage()` in
  `src/pwa/lib/native-bridge.js` picks it up automatically.
- Native biometrics: wrap Android `BiometricPrompt` to return real key-wrapped
  material (same rule as WebAuthn PRF: PIN stays fallback).
