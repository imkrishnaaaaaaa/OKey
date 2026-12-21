# OKey Android App Setup (Capacitor)

OKey's Android app wraps the built PWA (`dist/pwa`) using Capacitor.
The app config (`capacitor.config.json`), mobile safe-area CSS, hardware Back
button bridge, and deep-link parser (`src/pwa/lib/native-bridge.js`) are
already prepared in this repo.

## Why this was not built on the work laptop

- `@capacitor/*` packages need internet access to install (`npm install`).
- Release signing keys (`*.jks` / `*.keystore`) must live only on your
  personal PC and never inside git.

## Steps on your personal PC

1. Check what is installed:
   `node scripts/setup-android.mjs`
2. Build the web app:
   `npm run build:pwa`
3. Install Capacitor (one time):
   `npm install @capacitor/core @capacitor/app`
   `npm install -D @capacitor/cli @capacitor/android`
4. Create and sync the Android project:
   `node scripts/setup-android.mjs --init`
5. Add deep-link intent filter (`okey://`) in
   `android/app/src/main/AndroidManifest.xml` inside `.MainActivity` if you
   want `okey://new`, `okey://generator`, or `okey://health` links to open OKey.
6. Set app icons and splash screen from `assets/okey-orb.svg`.
7. Build a debug APK for sideload testing:
   `cd android && ./gradlew assembleDebug`
   Output: `android/app/build/outputs/apk/debug/app-debug.apk`
8. For Play Store release, create a keystore outside git and build an AAB:
   `cd android && ./gradlew bundleRelease`

## Optional native plugins (later)

- Keystore session-key storage: implement `Capacitor.Plugins.OKeyKeystore`
  with `get`, `set`, and `remove` methods. `selectSecureStorage()` in
  `src/pwa/lib/native-bridge.js` picks it up automatically.
- Native biometrics: wrap Android `BiometricPrompt` to return real key-wrapped
  material (same rule as WebAuthn PRF: PIN stays fallback).
