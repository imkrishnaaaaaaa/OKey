# OKey Handoff

"Your keys. Your galaxy. Sealed on this device before anything ever leaves it."

OKey is a zero-knowledge password and 2FA manager: a Chrome extension (MV3) and a PWA that share one core. Local-first, cloud sync optional, end-to-end encrypted (Argon2id PIN wrap, AES-256-GCM, 24-word recovery key). The cloud only ever sees ciphertext.

- Status date: `2026-12-21`
- Version: `2.3.0` (unified across `package.json`, `APP.VERSION` in `src/core/constants.js`, and `src/extension/manifest.json`)
- Active branch: `krishna/new-release` (created from commit `6e23761`, which already contains the 2026-12-19 autofill fixes)
- Single task backlog: [BACKLOG.md](BACKLOG.md) (**32 / 65 top-level = 49%**, **32 / 73 all checkboxes = 44%**)
- Work laptop rule: No enterprise Google account, browser profile, or personal cloud account was opened or linked during the 2026-12-21 session. Keep all testing on a personal or throwaway account on a separate Chrome profile or personal PC.

---

## Verified Baseline (2026-12-21)

Every check below passed locally in the sandbox with zero network access:

| Check | Result |
|---|---|
| `npm test` | **505 / 505 pass**, 0 fail (`tests/review-fixes.test.js` covers 17 review findings) |
| `npm run typecheck` (`tsc --noEmit`, TS 6.0.3 via `npx`) | **0 errors** across `src/core/**/*.js`, `src/ui/{route,latest,idle,session-neutral}.js`, `src/extension/content/{split-otp,fill-guard,field-kinds,fill-targets,submit-button,visibility}.js`, and `src/pwa/lib/{idb-adapter,session,pwa-ux,native-bridge}.js` |
| `npm run check:contrast` | **10 / 10** WCAG 2.2 AA token pairs pass (min 4.5:1) |
| `npm run build` | Exit 0 (`dist/extension` and `dist/pwa`, **`src/lib/firebase-config.local.js`** picked up, gitignored) |
| `node scripts/render-icons.mjs --check` | `ok: 7 icons present` |
| `npm run package:extension` | Created `dist/okey-extension-v2.3.0.zip` |
| `npm run checksums` | Wrote 53 SHA-256 lines to `dist/SHA256SUMS.txt` |
| Popup bundle budget (`dist/extension/popup/popup.js`) | `846,108` bytes (limit `921,600` bytes / 900 KB in `.github/workflows/ci.yml`) |
| `node scripts/setup-android.mjs` | All checks ok (`@capacitor/*` installed, `android/` scaffolded & synced, 26 custom OKey launcher icons & splashes from `assets/okey-orb.svg`); debug APK built at `android/app/build/outputs/apk/debug/app-debug.apk` (6.3 MB) |
| Playwright Chromium (isolated temp profile) | **16 / 16 pass** (extension ID `fmegecgpmghgnlbjfanplfnmeoodkcpk`, PWA manifest/SW/0 errors, onboarding -> 24 words -> Note/Card/Identity + type chips, Vault health, Diagnostics `2.3.0`, Rekey `Escape`, badge `position: fixed` centered `dy=0px` on both inputs) |
| `npm run test:rules` (Firestore emulator) | **10 / 10 pass**, 0 fail (owner `delete` on `/users/{uid}` and `/users/{uid}/devices/{deviceId}` verified). Fixed bogus `POST` in `tests/rules/firestore-rules.test.mjs`. |

---

## Remaining Work Checklist (personal PC + next agent)

All offline code-level items are done. The items below need a real browser, localhost socket, internet access, owner accounts, signing keys, or owner decisions.

### 1. Must run first before shipping or publishing rules
- [x] **Run Firestore rules emulator test:** `npm run test:rules` passed **10 / 10** (verified owner `delete` on `/users/{uid}` and `/users/{uid}/devices/{deviceId}` after fixing bogus `POST` in `tests/rules/firestore-rules.test.mjs`).
- [x] **Create/confirm local Firebase config:** `src/lib/firebase-config.local.js` exists, is gitignored (`.gitignore:30`, never committed), has 0 placeholders left, Google Client ID is set, and `npm run build` logs `firebase config: src/lib/firebase-config.local.js`.
- [ ] **Verify real Chrome autofill and UI flows:** Load `dist/extension` on `chrome://extensions` and run the full Autofill check list below plus Vault health, breach check, password history, Rekey modal, Device list modal, Delete account modal, Diagnostics (`#/diagnostics`), item types (`note`/`card`/`identity`), attachment upload/download, and keyboard Tab/Esc/focus return.
- [ ] **Verify real hardware and browser APIs:** WebAuthn PRF biometric quick unlock, camera/image QR scan (`BarcodeDetector`), screen reader pass, touch long-press targets, and PWA install/offline/update banners on phone and desktop.

### 2. Cloud, deploy, and store release (owner accounts needed)
- [ ] **Firebase and Google Cloud console:** Create/verify Firestore (`asia-south1`), publish updated `firestore.rules`, enable Email/Password and Google Auth, restrict the web API key, set `GOOGLE_EXTENSION_CLIENT_ID`, and live-test sync, restore, rekey, "Forgot your 24 words?", and in-app account deletion using a throwaway account (delete throwaway accounts afterward).
- [ ] **Deploy PWA to Cloudflare Pages:** Follow [docs/cloudflare-pages.md](docs/cloudflare-pages.md) (`npx wrangler pages deploy dist/pwa --project-name=okey`). Add the live domain to Firebase Authorized domains and API key referrers. Confirm `_headers` is active with `curl -I`.
- [ ] **Build Capacitor Android project and APK/AAB:** Capacitor packages are installed, `android/` is scaffolded (`okey://` intent filter + `android:allowBackup="false"` + `versionName "2.3.0"`), 26 custom OKey launcher icons & splash screens are rendered from `assets/okey-orb.svg` (`ic_launcher_background` = `#F5F5F7`), and debug APK is built (`android/app/build/outputs/apk/debug/app-debug.apk`, built with Temurin JDK 21 in `/tmp/jdk21`). Still open: sideload test on a real Android phone, optional `OKeyKeystore` / `BiometricPrompt` native plugins, and signed release AAB (`./gradlew bundleRelease`) using a keystore outside git.
- [ ] **Fill placeholders and capture store assets:** Replace `[REPLACE_WITH_SECURITY_EMAIL]`, `[REPLACE_WITH_OWNER_NAME]`, `[REPLACE_WITH_EFFECTIVE_DATE]`, and `[REPLACE_WITH_PRIVACY_URL]` in `SECURITY.md`, `LICENSE`, `docs/privacy.md`, `docs/terms.md`, `docs/chrome-web-store.md`, and `docs/google-play.md`. Capture desktop/mobile screenshots and a 1024x500 feature graphic. Optionally add `screenshots` to `src/pwa/manifest.webmanifest`.
- [ ] **Trigger first signed release workflow:** Push a `v*` tag to run `.github/workflows/release.yml` (keyless Sigstore `cosign sign-blob` signs `dist/SHA256SUMS.txt` and attaches `dist/okey-extension-v2.3.0.zip`).
- [ ] **Upload store packs:** Submit Chrome Web Store zip ([docs/chrome-web-store.md](docs/chrome-web-store.md)) and Google Play AAB ([docs/google-play.md](docs/google-play.md)).

### 3. Optional follow-ups and repo cleanup
- [ ] **Expand TypeScript `checkJs`:** `tsconfig.json` currently checks `src/core/**/*.js`, `src/ui/route.js`, and `src/pwa/lib/native-bridge.js`. Add `src/ui/**/*.js`, `src/pwa/**/*.js`, and `src/extension/**/*.js` one folder at a time.
- [ ] **Sticky header badge trade-off:** Revisit only if real sites cause false covered-badge refusals under sticky headers.
- [ ] **Old branch and planning docs:** Decide whether to port the mobile bottom nav from `krishna/backup/pwa-july-local` (`cbca596`) or delete the branch. Confirm whether to archive/delete `todo.md`, `revamp.md`, and `checklist.md`.

---

## Important Decisions and Guardrails (Do Not Break)

- **PIN wrap stays local:** `wrappedMaster` must never be written to Firestore or backups. Only the 24-word recovery wrap leaves the device.
- **Rekey cloud strategy:** `firestore.rules` refuses changing `salt` on an in-place update. `CloudSync.rekeyCloud()` deletes `vault/meta`, recreates it with `mustNotExist: true`, clears `_metaKey`/ledger/cursor before `pushEntries`, and pushes every re-encrypted entry with bumped `version`/`updatedAt`/`updatedBy`.
- **Account deletion safety order:** `reauthenticateUser()` -> `CloudSync.deleteAccount()` (vault, devices, user doc) -> `deleteAuthUser()` -> local wipe. Google re-authentication inside the MV3 extension popup is blocked by CSP, so `openDeleteAccountModal()` directs Google users to the PWA immediately.
- **Device-only settings:** `autoSubmitEnabled`, `autoFillSingleMatch`, `breachCheckEnabled`, and `diagnosticsEnabled` are stripped on remote merge (`DEVICE_ONLY` in `src/core/settings.js`). Cloud sync cannot turn them on silently.
- **HIBP breach check:** Default off. Sends only the first 5 characters of each password's SHA-1 hash with `Add-Padding: true`. Caches locally for 7 days. Clears cache and ignores late responses if turned off mid-flight.
- **Biometric / WebAuthn quick unlock:** Requires real WebAuthn PRF output to AES-GCM wrap the DEK (`src/core/biometric.js`). Copies the PRF buffer via `.slice()` before wiping. Refuses devices without PRF (no fake unlock gates). PIN remains the fallback.
- **Diagnostics:** Default off. Records sanitized error codes, counts, and byte sizes only. Never logs passwords, domains, usernames, tokens, or error bodies.
- **Encrypted fields in entry payload:** `passwordHistory` (max 10), `card`, `identity`, and `attachments` (max 3 files, 32 KB total) live inside the encrypted payload and are wiped in `tombstone()`. Non-login types (`note`, `card`, `identity`) are skipped in password-health scoring.
- **Single version:** `tests/version-sync.test.js` enforces that `package.json`, `APP.VERSION`, and `src/extension/manifest.json` stay equal (`2.3.0`).
- **Fake DOM test quirks (`tests/helpers.js`):** Setting `disabled` via attributes does not mirror `.disabled` property; `el.querySelector()` returns a truthy stub `El`. Set `el.disabled = true` directly and use `WeakMap` or `find()` where tests run under fake DOM.
- **Android package ID:** `app.okey.vault` in `capacitor.config.json`. Confirm/change before the first Play Store upload.

---

## Summary of Work Completed on 2026-12-21

### Batch 1 (Quick Dev + Milestone 1)
- Added split OTP box filling (`src/extension/content/split-otp.js`, wired into `content.js`, `tests/split-otp.test.js`).
- Updated web-page badge (`SVG_KEY` in `src/extension/content/content.js`) to the keyhole orb mark.
- Centered two-pane PWA toast on the right pane (`body.ok-has-split` in `src/ui/app-core.js`, `styles/nebula/screens.css`).
- Unified version to `2.3.0` (`package.json`, `src/core/constants.js`, `src/extension/manifest.json`, `tests/version-sync.test.js`).
- Hardened sync (`updatedBy` device-id tie-break, `currentDocument.updateTime` CAS on `vault/meta`, 30-day tombstone pruning, `tests/sync-hardening.test.js`).
- Added Vault Health dashboard (`src/core/vault-health.js`, `src/extension/ui/views-health.js`, `#/health`, `tests/vault-health.test.js`, `tests/views-vault-m1.test.js`).
- Added Rekey modal (`openRekeyModal` in `views-vault.js`, `CloudSync.rekeyCloud`, `Vault.rekey`).
- Added in-app account deletion (`openDeleteAccountModal`, `firebase.js`, `cloud.js`, `cloud-sync.js`, `firestore.rules`).
- Added `SECURITY.md`, `src/pwa/_headers` (copied by `build.mjs`), `scripts/checksums.mjs` (`tests/checksums.test.js`), `README.md`, refreshed `docs/architecture.md`, and consolidated `BACKLOG.md`.
- Fixed 4 `code-doctor` bugs (`openRekeyModal` wrong-PIN probe lockout, `Vault.rekey` undecryptable refusal + version bump + clear-before-push, tombstone ledger removal only after cloud delete succeeds, upfront Google-in-extension delete gate + `ctx.deletingAccount` toast suppression; locked by `tests/code-doctor-fixes.test.js`).

### Batch 2 (Tests, CI, PWA UX, Device List, Breach Check, Password History, Cleanup)
- Added `tests/delete-account-ui.test.js`, CI popup 900 KB bundle check and `_headers` check (`.github/workflows/ci.yml`), and `scripts/render-icons.mjs`.
- Upgraded `src/pwa/manifest.webmanifest` and added offline/install/SW-update banners (`src/pwa/lib/pwa-ux.js`, `src/pwa/sw.js`, `src/pwa/app.js`, `src/pwa/app.css`, `tests/pwa-ux.test.js`).
- Added read-only device inventory under `users/{uid}/devices/{deviceId}` (`firestore.rules`, `cloud.js`, `cloud-sync.js`, `cloud-sync-factory.js`, `openDevicesModal` in `views-vault.js`, `tests/device-list.test.js`).
- Added opt-in HIBP k-anonymity breach check (`src/core/breach-check.js`, `views-health.js`, CSP updates, `tests/breach-check.test.js`).
- Added encrypted `passwordHistory` (max 10, Detail view collapsible reveal/copy, `tests/password-history.test.js`).
- Fixed concurrent decrypt-vs-save tie-break bug in `Vault.mergeRemoteRecords` (snapshot `{ v, at, by }` before async decrypt).
- Deleted 7 unreferenced assets (`assets/logo.svg`, `assets/okey-mark.svg`, `assets/okey-icon-tile.svg`, `assets/okey-icon-maskable.svg`, `assets/icon-192.png`, `assets/icon-512.png`, `assets/icon-512.webp`). Only `assets/okey-orb.svg` remains.

### Batch 3 (Remaining Offline Security & Milestone 3)
- Upgraded `src/extension/content/split-otp.js` for 4 to 8 single-digit boxes wrapped in sibling divs (`tests/split-otp.test.js`).
- Added `.github/workflows/release.yml` (keyless Sigstore `cosign sign-blob` signing of `dist/SHA256SUMS.txt`) and `scripts/package-extension.mjs`.
- Added WebAuthn PRF biometric quick unlock (`src/core/biometric.js`, Settings toggle, Lock button, `tests/biometric.test.js`).
- Wrote `docs/sharing-design.md`.
- Added `note`, `card`, `identity`, and capped `attachments` (max 3, 32 KB total) in `constants.js`, `schema.js`, `vault.js`, `vault-health.js`, `views-vault.js`, and `tests/item-types.test.js`.
- Added client-side 2FA QR image scanner (`src/core/qr-scan.js`, `renderEdit` button, `tests/qr-scan.test.js`).
- Added WCAG 2.2 AA contrast checker (`scripts/check-contrast.mjs`, 10/10 pass) and dynamic `aria-label` updates on reveal toggles.
- Added i18n framework (`src/core/i18n.js`, `src/core/locales/en.js`, `tests/i18n.test.js`).
- Added opt-in local diagnostics (`src/core/diagnostics.js`, `src/extension/ui/views-diagnostics.js`, `#/diagnostics`, `recordSyncError` wiring, `tests/diagnostics.test.js`).
- Added 1Password CSV + KeePass CSV importers and duplicate detection/merge UI (`src/core/import-export.js`, `views-vault.js`, `views-health.js`, `tests/duplicates-importers.test.js`).

### Batch 4 (TypeScript checkJs, Attachments UI, Store Docs, PWA/Android Prep)
- Added `tsconfig.json` (`allowJs`, `checkJs`, `noEmit`) and fixed 50 JSDoc/type errors across `src/core/`, `src/ui/route.js`, and `src/pwa/lib/native-bridge.js` (`npm run typecheck` exits 0).
- Added attachment upload/remove/download UI in `views-vault.js` (32 KB max).
- Added `LICENSE` (MIT draft), `docs/privacy.md`, `docs/terms.md`, `docs/chrome-web-store.md`, and `docs/google-play.md`.
- Added `src/pwa/lib/native-bridge.js` (Android hardware Back button with modal/locked/home priority, safe `okey://` deep links, `OKeyKeystore` hook, `tests/native-bridge.test.js`), cached `icon-maskable-512.png` in `src/pwa/sw.js`, added standalone mobile meta tags in `src/pwa/index.html`, and created `capacitor.config.json`, `scripts/setup-android.mjs`, `docs/android-setup.md`, and `docs/cloudflare-pages.md`.
- Added `typecheck`, `check:contrast`, `checksums`, and `package:extension` scripts in `package.json`.

---

## Branches

| Branch | What it holds |
|---|---|
| `krishna/new-release` | Current active work (uncommitted 2026-12-21 batches on top of `6e23761`). |
| `krishna/backup/pwa-july-local` | Old commit from 2026-07-05 (`cbca596`, PWA bottom nav before redesign). Decision pending. |
| `before-final` (local) | Points to the July commit. `origin/before-final` is the November work. |
| `main`, `master` | Old commits. |

---

## Complete Manual Test Plan (Brave / Chrome, Android Phone, Cloud)

Run these tests in order before tagging `v2.3.0`. Use a **throwaway account** for any destructive cloud check.

### A. Extension in Brave / Chrome (`dist/extension` reloaded on `brave://extensions`)
- [ ] **Settings check:** Popup -> Settings -> confirm **Auto-submit after fill** is ON (old installs saved `false`).
- [ ] **LeetCode login:** Confirm lock badge sits vertically centered on input, clicking while locked opens PIN iframe with NO Submit button, typing 4th digit auto-submits, wrong PIN shows error and slows retry, correct PIN opens saved logins and fills/submits (unless LeetCode shows a disabled/CAPTCHA-gated button).
- [ ] **Extension reload guard:** Keep a page open, reload OKey on `brave://extensions`, click the in-page badge, confirm toast says `"OKey was updated. Reload this page to use autofill."` with zero uncaught `sendMessage` console errors.
- [ ] **Auto-detect & wildcards:** Open any HTTPS site -> Add item -> confirm Site name & Domain auto-fill, Site name caps at 30 chars, and saving `www.example.com/*` matches sub-pages.
- [ ] **Keyboard & PIN navigation:** Check gap click focuses first empty PIN cell, `ArrowLeft`/`ArrowRight` moves between cells, `Enter` submits, `Escape` closes dropdown without closing parent modal, `Escape` closes in-page picker/unlock iframe, and `Escape` goes back on right-pane views.
- [ ] **Item types & attachments:** Add a Note, an empty Card, an empty Identity, and a Login with a 32,000-byte attachment. Confirm all render in list, filter chips (`Notes`, `Cards`, `Identities`) work, card secret reveal/copy works, and attachment downloads cleanly.
- [ ] **Breach check CORS (`review.md` #17):** Turn on Breach check in Vault health and verify `https://api.pwnedpasswords.com/range/` succeeds without CORS errors. Add `host_permissions` entry only if blocked.
- [ ] **Vault health & duplicates:** Confirm `Duplicate logins` merge keeps unique tags/notes/custom fields and prepends duplicate password to history. Double-clicking `Turn on and check` sends only one run.
- [ ] **1Password / KeePass CSV import:** Import a 1Password CSV without an `OTPAuth` column and confirm titles are preserved.
- [ ] **Rekey flow (offline -> online):** Disconnect network, run Rekey, press `Esc` before confirming words (old PIN/words must still work). Rekey again and confirm words; confirm offline warning shows; reconnect and click **Sync now** (must finish rekey instead of failing with `VAULT_EXISTS`).
- [ ] **Biometric in extension popup (`review.md` #7):** Confirm biometric toggle is hidden in the extension popup (shown only in the PWA).
- [ ] **Screen reader & keyboard focus trap:** Tab through open modals (must stay trapped inside), press `Escape` (focus must return to the opening button).

### B. Android APK Sideload Test (`android/app/build/outputs/apk/debug/app-debug.apk`)
- [ ] **Install & icon/splash:** Copy APK to phone, install, verify OKey orb launcher icon (round & adaptive) and `#F5F5F7` splash screen display cleanly.
- [ ] **First launch & offline unlock:** Create vault, confirm 24 words, lock app, reopen, unlock with PIN.
- [ ] **Hardware Back button:** Open modal -> Back closes modal; open Settings/Detail -> Back returns to list; on Home -> Back minimizes app.
- [ ] **Deep links (`okey://`):** Test `adb shell am start -a android.intent.action.VIEW -d "okey://health" app.okey.vault` while unlocked AND while locked (should open Health after unlock).
- [ ] **Touch targets & safe areas:** Verify long-press row selection, bottom/top notch padding, and offline/install banners.
- [ ] **Backup disabled check:** Confirm Android settings/Auto Backup does not back up OKey app data (`android:allowBackup="false"`).

### C. Live Cloud & Throwaway Account Tests (after publishing `firestore.rules`)
- [ ] **Publish rules first:** `firebase deploy --only firestore:rules` (local emulator already passed `10/10`).
- [ ] **Two-device sync:** Sign in on PWA + extension with same throwaway account; add/edit/delete on one and confirm sync on the other.
- [ ] **Device inventory:** Open Settings -> Devices -> confirm both devices appear with `This device` badge.
- [ ] **Google sign-in in extension:** Verify OAuth popup works with `GOOGLE_EXTENSION_CLIENT_ID` in `src/lib/firebase-config.local.js`.
- [ ] **Forgot 24 words / Start fresh:** Test offline reset AND signed-in full reset + `Reset this device only & sign out` on throwaway account.
- [ ] **In-app account deletion:** Test Email/Password deletion (check `Esc` blocked while busy, verify cloud vault + devices + user doc + Auth user deleted). Confirm Google user in extension popup sees the PWA notice.
- [ ] **PWA WebAuthn biometric quick unlock:** On a real HTTPS phone/laptop supporting PRF, enable biometric unlock, lock, unlock with fingerprint/face, run Rekey, and verify biometric resets to OFF cleanly.
- [ ] **Cleanup:** Delete throwaway test accounts from Firebase Authentication > Users.

## Autofill Check List (run in real Chrome)

Use a test login saved as `google.com`, with a TOTP secret, and a throwaway Google account that asks for a 2FA code.

| Check | Expected |
|---|---|
| Open `accounts.google.com` while locked, click email box | Lock icon shows. Clicking asks for PIN. |
| Unlocked, click lock icon once | Email fills and "Next" is pressed (not "Forgot email?"). |
| Password page | Password fills and "Next" is pressed (not "Forgot password?"). |
| 2-Step Verification code page | Code fills and "Next" is pressed (not "Try another way"). |
| All three pages | Finish within 60 seconds of the click. |
| Six one-digit code boxes | No lock icon on the boxes; fills one digit per box during a fill session. |
| Disabled Sign in button | Waits up to 1.5 seconds for it to enable, then presses it. |
| Cookie banner with "Accept and continue" | Never pressed. |

If a step fails, check the button word lists (`GO` and `NOT`) in `src/extension/content/submit-button.js` and container logic in `src/extension/content/split-otp.js`.

---

## Setup, Build, and Console Steps (new personal PC)

```bash
git clone https://github.com/imkrishnaaaaaaa/OKey.git
cd OKey
npm ci
# Copy src/lib/firebase-config.js to src/lib/firebase-config.local.js and fill in values
npm run typecheck
npm run check:contrast
npm test
npm run test:rules        # run before publishing firestore.rules (needs Java 11+)
npm run build
npm run package:extension
npm run checksums
```

- **Extension:** `chrome://extensions`, Developer mode, Load unpacked -> `dist/extension`.
- **PWA local test:** `python3 -m http.server 8770 --bind 127.0.0.1` inside `dist/pwa`, open `http://localhost:8770`. Clear site data after rebuilds so the old service worker does not serve stale files.
- **Google sign-in in extension:** Fixed ID `fmegecgpmghgnlbjfanplfnmeoodkcpk` (from `key` in `src/extension/manifest.json`). Redirect URI: `https://fmegecgpmghgnlbjfanplfnmeoodkcpk.chromiumapp.org/`. Add test users in OAuth consent screen, create Web OAuth client, put Client ID in `GOOGLE_EXTENSION_CLIENT_ID` in `src/lib/firebase-config.local.js`, safelist in Firebase Console if needed.
- **Firebase Console:** Create Firestore (`asia-south1`, production mode), publish `firestore.rules` (`firebase deploy --only firestore:rules`), enable Google + Email/Password auth, add PWA domain to Authorized domains, restrict web API key to Identity Toolkit, Token Service, and Cloud Firestore APIs only.

---

## Key Files

| File | Purpose |
|---|---|
| `BACKLOG.md` | Single consolidated checklist and progress table |
| `src/core/vault.js` | Vault lifecycle, encryption, merge, rekey, tombstone pruning |
| `src/core/cloud.js` | Firestore REST store (meta, settings, entries, devices, delete) |
| `src/core/cloud-sync.js` | Sync controller, CAS meta sync, `rekeyCloud`, `deleteAccount`, `startFresh` |
| `src/core/schema.js` | Entry normalization/validation (`password`, `totp`, `note`, `card`, `identity`, `attachments`) |
| `src/core/vault-health.js` | On-device health scorer (skips note/card/identity) |
| `src/core/breach-check.js` | Opt-in HIBP k-anonymity range check with 7-day cache |
| `src/core/biometric.js` | WebAuthn PRF key-wrapping quick unlock |
| `src/core/diagnostics.js` | Opt-in local-only safe counters |
| `src/core/i18n.js`, `src/core/locales/en.js` | Lightweight i18n helper and English catalog |
| `src/core/qr-scan.js` | Native `BarcodeDetector` `otpauth://` QR reader |
| `src/core/import-export.js` | Importers (OKey, Chrome, Bitwarden, LastPass, Zoho, 1Password, KeePass, otpauth) + duplicate finder/merge |
| `src/extension/content/content.js`, `split-otp.js` | Autofill badge, fill session, split OTP boxes, auto-submit |
| `src/extension/ui/views-vault.js` | List, detail, edit (item types, QR, attachments), generator, settings, modals |
| `src/extension/ui/views-health.js`, `views-diagnostics.js` | Vault health + duplicates + breach check, diagnostics screen |
| `src/pwa/lib/pwa-ux.js`, `src/pwa/lib/native-bridge.js` | Offline/install/SW-update banners, Capacitor Back button/deep-links/Keystore hook |
| `firestore.rules`, `tests/rules/firestore-rules.test.mjs` | Cloud security rules and emulator tests |
| `capacitor.config.json`, `scripts/setup-android.mjs` | Ready-to-sync Android Capacitor config and setup checker |
| `scripts/package-extension.mjs`, `scripts/checksums.mjs`, `scripts/check-contrast.mjs`, `scripts/render-icons.mjs` | Release zip, SHA-256 checksums, WCAG AA contrast check, icon verifier/renderer |
| `.github/workflows/ci.yml`, `.github/workflows/release.yml` | CI checks (incl. 900 KB popup limit) and Sigstore-signed release workflow |
| `docs/architecture.md`, `docs/sharing-design.md`, `docs/android-setup.md`, `docs/cloudflare-pages.md` | Architecture, sharing design, Android build, and Cloudflare deploy guides |
| `LICENSE`, `SECURITY.md`, `docs/privacy.md`, `docs/terms.md`, `docs/chrome-web-store.md`, `docs/google-play.md` | Security/legal/store drafts (contain `[REPLACE_WITH_...]` placeholders) |
