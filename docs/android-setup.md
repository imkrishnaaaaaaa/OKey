# OKey Android app

The Android app is the web app (`dist/pwa`) inside an Android shell made with Capacitor, a tool that runs a web page as a phone app. What a web page cannot do on a phone is in the Java files in `android/app/src/main/java/app/okey/vault/`. The page talks to one of them, `OKeyNativePlugin.java`, and finds it through `src/core/native.js`. The others fill in logins in other apps.

## Status on 2026-12-24

The app builds with Capacitor 9.2, Gradle 9.8.2 and Android API 37, and passes 10 tests on an Android 16 emulator: sync with a fake Firebase, saving files, fingerprint, the Back button, links, the clipboard and filling in another app. Not tested yet: a real phone, Google sign-in, the camera scanner, and filling in Chrome.

## Build an APK for your own phone

You need Node.js 24 or newer (required by Capacitor CLI 9 for `cap sync android`), JDK 21 and the Android SDK. `node scripts/setup-android.mjs` shows what is missing.

1. Run `npm ci`.
2. Put your Firebase values in `src/lib/firebase-config.local.js`. Without them the app works, but only on the phone itself, with no sync.
3. Run `npm run android:debug`, with `JAVA_HOME` set to a JDK 21. The first time Gradle downloads the Android platform it needs.
4. Connect the phone with USB debugging on and run `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`.
5. Go through section B of the manual test plan in [HANDOFF.md](../HANDOFF.md).

Screenshots of the app are black on purpose, because OKey blocks them. The store pictures in `docs/store/` come from the web app in a phone sized test browser, and `tests/local/screens.mjs` makes them again.

## Make Google sign-in work in the app

Google shows its account chooser only to apps it knows by their signing key. Email and password work without these steps.

1. Print the fingerprint of the debug key: `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android`. Copy the SHA-1 line.
2. In the Google Cloud project that Firebase uses, create an OAuth client of type Android with the package name `app.okey.vault` and that SHA-1.
3. Make sure `GOOGLE_EXTENSION_CLIENT_ID` in `src/lib/firebase-config.local.js` holds the **Web** client id of the same project. The app and the extension share it. While it is the placeholder, the app hides the Google button.
4. Repeat step 2 with the SHA-1 of the release key, and with the one Google Play shows under App signing after the first upload.

## Build the signed release

Whoever has the signing key can publish updates as OKey, and without it you cannot update the app. Keep it outside the repo and make a backup.

1. Make the key once: `mkdir -p ~/.okey && keytool -genkeypair -v -keystore ~/.okey/okey-release.jks -alias okey -keyalg RSA -keysize 4096 -validity 10000`
2. Create `~/.okey/android-signing.properties`:

   ```
   storeFile=/Users/you/.okey/okey-release.jks
   storePassword=...
   keyAlias=okey
   keyPassword=...
   ```

   To keep the file somewhere else, put its path in the variable `OKEY_ANDROID_SIGNING`.
3. Run `npm run android:release`. The file for Google Play is `android/app/build/outputs/bundle/release/app-release.aab`. Without the signing file the build still works, but Google Play refuses the result.

The version comes from `package.json`. Version `2.3.0` becomes version code `20300`, and Google Play accepts only a higher number each time, so raise the version before every upload.

## What `OKeyNativePlugin.java` does

| Method | Why the page cannot do it |
|---|---|
| `biometricSeal`, `biometricOpen`, `biometricForget` | An app's web view has no WebAuthn. The phone's key store seals the vault key with a key that works only after a strong fingerprint or face check. Android deletes that key when a new fingerprint is added, and OKey then asks for the PIN. Android 10 and older keep the PIN only. |
| `saveFile` | Web downloads do nothing in an app. This opens the "Save as" screen. |
| `copySecret` | A web page cannot hide a password from the clipboard preview, and cannot clear the clipboard from the background. |
| `googleIdToken` | Google refuses its sign-in page in a web view. |
| `scanQr` | Opens Google's scanner for 2FA codes, also for the export of Google Authenticator with many accounts. OKey needs no camera permission, and no photo of the code is stored. |
| `autofillRequest`, `autofillFinish`, `autofillStatus`, `autofillEnable`, `autofillDisable` | Fill in other apps, see below. |

Android can pause an app that is in the background. The clipboard is then cleared when the app wakes up or is opened again, which can be later than the time set in Settings.

## Filling in other apps

The user turns it on in OKey's Settings, and Android asks once more on its own screen. After that Android calls `OKeyAutofillService` whenever a login box is tapped. The service finds the boxes (`LoginForm.java`) and offers one row, "Fill with OKey". It holds no password. The row opens `AutofillActivity`, which is OKey's own page with the normal lock screen, and after a choice the two values go back to the waiting app.

A browser tells Android which website is open, and OKey then offers only the logins of that website. Any app could claim to show `google.com`, so OKey believes only the browsers listed in `LoginForm.java`, and only when the system or an app store installed them. In every other app the user picks a login once. OKey remembers the choice together with the app's signing key, so an app that copies the name of another one does not get its login.

For Chrome the user also has to turn on Settings > Autofill services > Autofill using another service.
