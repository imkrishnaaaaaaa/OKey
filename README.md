# OKey

OKey is a zero-knowledge password and 2FA manager. It comes as a Chrome extension (Manifest V3), a progressive web app (PWA) and an Android app made with Capacitor. All three share the same encryption core, sync layer, and UI modules.

Version: `2.3.0` (single source across `package.json`, `src/core/constants.js`, and `src/extension/manifest.json`).

## Security model

- **On-device encryption:** Each login payload is encrypted with AES-256-GCM under a random 256-bit data encryption key (DEK).
- **PIN wrapping stays local:** Your 4-digit PIN derives a key through Argon2id (64 MiB, 3 iterations, 1 lane, PBKDF2-SHA256 fallback) to wrap the DEK. That wrap (`wrappedMaster`) never leaves the device and Firestore rules reject it.
- **Recovery key:** A 24-word BIP-39 recovery key wraps the same DEK for cloud restore and encrypted backups.
- **Untrusted cloud:** Firestore holds ciphertext plus minimal metadata (`entryType`, `version`, `isDeleted`, `updatedAt`, `updatedBy`, `displayOrder`, `isPinned`). Website and folder are encrypted, so the cloud copy does not show which sites you use. Each entry also seals its `id` inside its ciphertext, so tampered metadata cannot swap records.
- **Extension isolation:** Autofill badges live in a closed shadow root with visibility checks. PIN entry and the login picker run inside cross-origin extension iframes. TOTP codes are computed in the service worker.
- **Android app:** Fingerprint unlock uses a key in the Android Keystore. When OKey fills in another app, the vault opens on OKey's own lock screen, and the other app gets only the login you pick.

Read [SECURITY.md](SECURITY.md) for the full threat model and disclosure process. Read [docs/architecture.md](docs/architecture.md) for module boundaries and sync details.

## Run locally

Requirements: Node.js 22 or newer. The Firestore emulator needs Java 11 or newer, and the Android app needs JDK 21 and the Android SDK.

```bash
git clone https://github.com/imkrishnaaaaaaa/OKey.git
cd OKey
npm ci
npm test
npm run build
npm run checksums
```

By default, `build.mjs` reads `src/lib/firebase-config.js`, which contains placeholders so the repo builds in local-only mode with no cloud sync. To enable cloud sync on your machine:

1. Copy `src/lib/firebase-config.js` to `src/lib/firebase-config.local.js` (ignored by git).
2. Fill in the Firebase web config and, for extension Google sign-in, `GOOGLE_EXTENSION_CLIENT_ID`.
3. Run `npm run build`. The build log prints `[build] firebase config: src/lib/firebase-config.local.js`.

### Load the Chrome extension

1. Open `chrome://extensions` and turn on Developer mode.
2. Click Load unpacked and choose `dist/extension`.
3. After rebuilding, press the reload button on the OKey card.

### Run the PWA locally

```bash
python3 -m http.server 8770 --bind 127.0.0.1 --directory dist/pwa
```

Open `http://localhost:8770`. After a rebuild, clear site data in DevTools (`Application > Storage > Clear site data`) so the old service worker stops serving cached files.

## Scripts

| Command | What it does |
|---|---|
| `npm run build` | Bundles `dist/extension` and `dist/pwa` with esbuild |
| `npm run build:extension` | Bundles only `dist/extension` |
| `npm run build:pwa` | Bundles only `dist/pwa` including `sw.js` and `_headers` |
| `npm run check:contrast` | Checks 10 WCAG 2.2 AA color token pairs |
| `npm run typecheck` | Runs `tsc --noEmit` over every file in `src/`. `npm ci` installs TypeScript |
| `npm run test:local`, `npm run test:android` | Tests in a real browser and on an Android emulator, see `tests/local/README.md` |
| `npm run android:debug` | Builds the web app and an APK for your own phone, see `docs/android-setup.md` |
| `npm run progress` | Counts the checkboxes in `BACKLOG.md` and updates the table at its top |
| `npm run package:extension` | Creates `dist/okey-extension-v2.3.0.zip` |
| `npm run checksums` | Writes `dist/SHA256SUMS.txt` with SHA-256 hashes for built files |
| `npm test` | Runs Node unit and UI tests in `tests/*.test.js` |
| `npm run test:rules` | Runs `tests/rules/firestore-rules.test.mjs` against the Firestore emulator |

## Project layout

```text
src/core/            Shared crypto, vault, health, sync, import/export, schema
src/lib/             Firebase init, auth helpers, cloud sync factory
src/ui/              Shared shell, routing, component kit, icons
src/extension/       MV3 service worker, content scripts, picker, popup views
src/pwa/             PWA entry, service worker, manifest, Cloudflare _headers
android/             Capacitor Android project, with OKey's own Java code
styles/nebula/       Shared light-only design system CSS
scripts/             Release, icon, contrast, packaging, and Android setup scripts
types/               Browser features the type checker does not know
tests/               Unit, UI, fake web page, and Firestore rules tests
tests/local/         Tests in a real browser and on an Android emulator
docs/store/          Pictures for the Chrome Web Store and Google Play
```

## Pending work

All open tasks live in [BACKLOG.md](BACKLOG.md).
