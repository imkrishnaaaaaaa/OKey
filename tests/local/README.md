# Tests in a real browser and on an Android emulator

The tests in `tests/` run in Node on a fake page, so they cannot see layout, real clicks or Android. These can. They use a copy of OKey that talks only to Firebase emulators on this computer, with made up accounts. `prepare.mjs` makes that copy and never takes your real `firebase-config.local.js` along.

They found bugs that 600 other tests did not: "Delete account" did nothing when pressed, and the sync icon never stopped turning.

## Web app and extension

```bash
npx playwright install chromium   # once, about 600 MB
npm run test:local                # about 4 minutes, needs Java for the Firestore emulator
```

`web.test.mjs` checks that the web app works. `web-more.test.mjs` tries to break it: bad input, fast fingers, keyboard only, full storage, every screen in four sizes. `web-cloud.test.mjs` breaks the server and changes the same login on two devices. `extension.test.mjs` fills and saves logins on made up pages.

A page fails its test when it reports an error in the console or calls any address outside this computer.

## Android

You need the Android SDK and an emulator with a Google Play image of Android 16. The tests remove OKey from that emulator and set a screen lock (PIN 1111), which they also type after a restart, so use one that you do not need for anything else.

1. Start the emulators of Firebase: `npx firebase-tools@14.27.0 emulators:start --only auth,firestore --project demo-okey`
2. Start the phone: `emulator -avd <name> -port 5580`
3. Run `npm run test:android`

The fingerprint comes from the emulator's fake sensor. `login-app/` is a small app with two login boxes that OKey fills in and saves from.

## Pictures

`node tests/local/screens.mjs <folder>` photographs the main screens in three sizes. With `store` as a second argument it also writes the store pictures to `docs/store/` and the ones for the web app manifest.
