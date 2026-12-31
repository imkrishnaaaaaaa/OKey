# OKey Backlog

This is the single list of all pending work items for OKey. The findings of the last code review are in [review.md](review.md), with their own progress.

Status date: `2026-12-31`. Active branch: `krishna/new-release`.

---

## Progress

<!-- progress:start (npm run progress writes this part) -->
| Section | Progress | | Done | Open |
|---|---|---:|---:|---:|
| Work list for 2026-12-24, part 1 (offline code work) | `####################` | 100% | 12 | 0 |
| Work list for 2026-12-24, part 2 (web app and Android app) | `####################` | 100% | 17 | 0 |
| Work list for 2026-12-24, part 3 (real tests, two features, new look) | `####################` | 100% | 10 | 0 |
| Work list for 2026-12-25 | `####################` | 100% | 7 | 0 |
| Work list for 2026-12-30 | `####################` | 100% | 13 | 0 |
| Work list for 2026-12-31 (full test) | `####################` | 100% | 4 | 0 |
| Work list for 2026-12-31 (review) | `############........` | 60% | 3 | 2 |
| 1. Needs owner involvement (manual tests, console, decisions) | `############........` | 60% | 15 | 10 |
| 2. Milestone 1 remaining (security and trust) | `####################` | 100% | 1 | 0 |
| 3. Milestone 2 (PWA and Android / Capacitor release) | `######..............` | 30% | 3 | 7 |
| 5. Engineering and cleanup | `####################` | 100% | 2 | 0 |
| Done on 2026-12-21 | `####################` | 100% | 30 | 0 |
| **Total** | `#################...` | 86% | 117 | 19 |
<!-- progress:end -->

The open items need a real phone, one of your accounts, or a decision by you. All unit and browser tests pass on the newest code. The Android tests last ran before the review fixes of 2026-12-31.

---

## Work list for 2026-12-24, part 1 (offline code work)

All of this runs on the work laptop with the network blocked: no browser, no account, no download. An item is ticked only when its tests have run and passed.

**A. Fix bugs**

- [x] 1. Rekey never loses a login that another device saved, and survives a crash half way.
- [x] 2. Auto-submit never presses an eye, clear, menu or unnamed icon button.
- [x] 3. Split code boxes: stop asking for the secret again and again when the code length does not match.

**B. Autofill and types**

- [x] 4. Find login boxes inside open shadow DOM, and boxes that become login boxes after the page has loaded.
- [x] 5. Run the real `content.js` against fake login pages in tests.
- [x] 6. Type-check every file in `src/` (133 errors at the start).

**C. Tests and review**

- [x] 7. Tests for the Vault health and Diagnostics screens, with slow and failed states.
- [x] 8. Broken and odd files for every importer and for backup restore.
- [x] 9. Second review of the vault, sync and biometric code, with proven problems fixed.

**D. Finish**

- [x] 10. Contrast and Firestore rules checks in GitHub Actions.
- [x] 11. Correct old facts in `HANDOFF.md` and `BACKLOG.md`, and keep one test list for the personal laptop.
- [x] 12. Run every check again.

---

## Work list for 2026-12-24, part 2 (web app and Android app)

Checked with unit tests at first. Part 3 then ran it in a test browser and on an Android 16 emulator. The checks on a real phone and a real website are in [HANDOFF.md](HANDOFF.md), sections B and D of the manual test plan.

**A. Web app (PWA)**

- [x] 1. Auto-lock follows the clock, so a phone or laptop that slept for hours is locked when it wakes (`src/ui/idle.js`).
- [x] 2. The first visit no longer reloads by itself while the user types, an update in one tab leaves the others alone, and an app that stays open looks for updates every hour (`src/pwa/lib/pwa-ux.js`).
- [x] 3. A copied password is also cleared when the user was in another tab at that moment (`src/ui/kit.js`).
- [x] 4. The offline, install and update bars push the page down. Before, they covered the Add and Settings buttons (`src/pwa/app.css`).
- [x] 5. OKey asks the browser to keep the vault when the disk is full.
- [x] 6. iPhone and iPad users see how to install, because Safari has no install button.
- [x] 7. A vault that was made offline can be connected with email and password in Settings. Before, only Google was offered there.
- [x] 8. Tablets can turn the installed app, themed home screens get a one colour icon, and a file that is missing offline no longer turns into the app page.

**B. Android app**

- [x] 9. Backups, exports, recovery words and attachments are saved through the phone's "Save as" screen. A web download does nothing in an Android app, and OKey said "saved" anyway.
- [x] 10. Copied secrets are hidden from the clipboard preview and cleared by the phone, also after the app was in the background.
- [x] 11. No screenshots, an empty preview in recent apps, no copy of the vault to a new phone, no vault key in web storage, and no plugin calls in the phone's log.
- [x] 12. Google sign-in through the phone's account chooser, because Google refuses its web page inside an app.
- [x] 13. Back minimizes the app instead of closing it, and goes to the list from a screen that a link opened.
- [x] 14. No service worker inside the app. It would keep showing the old version after an update.
- [x] 15. Dark status bar icons on the light screens, room for the camera notch on older phones, and a themed icon.
- [x] 16. The version comes from `package.json`, and the release build signs itself when the signing file exists outside the repo.
- [x] 17. GitHub Actions builds the debug APK on every push.

---

## Work list for 2026-12-24, part 3 (real tests, two features, new look)

- [x] 1. Fill in other Android apps: "Fill with OKey" under login boxes, OKey's own lock screen, and a remembered choice per app (`OKeyAutofillService.java`, `LoginForm.java`, `src/pwa/views-autofill.js`).
- [x] 2. Read 2FA QR codes with the phone's camera, and from a picture on every device (`src/pwa/lib/qr-reader.js`).
- [x] 3. The Android project moved to Capacitor 9 and Gradle 9.8, with the first full build and a signed release build.
- [x] 4. Tests in a real browser against a local fake Firebase, no account needed (`tests/local/`).
- [x] 5. Tests on an Android 16 emulator: sync, saving files, fingerprint, Back, links, clipboard and filling another app.
- [x] 6. Bugs these tests found: "Delete account" did nothing when pressed, the sync icon turned forever, and a user name box known only by `autocomplete="username"` stayed empty.
- [x] 7. A new icon set with one line weight, icons in Settings, and calm letter tiles.
- [x] 8. New motion: the orb is a dial that opens, screens move in the direction you go, nothing loops while idle. 60 pictures a second with the processor slowed 4 times.
- [x] 9. A new app icon for the extension, the web app and Android, drawn by `scripts/render-icons.mjs`.
- [x] 10. Findings of [the second review](docs/archive/review-2026-12-24-second.md): 53 of 55 are verified. The other two wait for the first store upload and the owner details, and are S6 and S7 in [review.md](review.md) now.

Saving a login that you type in another Android app came later. It is item 13 of the work list for 2026-12-30.

---

## Work list for 2026-12-25

- [x] 1. The panel on a page takes clicks again on login pop-ups that block the rest of the page (LeetCode).
- [x] 2. Import 2FA codes from Google Authenticator: camera in the Android app, pictures, or text (`src/core/otp-migration.js`).
- [x] 3. Phone screens are no longer 22 px too wide after a screen change.
- [x] 4. The unlock window on a page says how long it waits after a wrong PIN, and Google sign-in says why it failed.
- [x] 5. Tests that failed at random on a busy computer. The Android tests unlock the test phone themselves.
- [x] 6. New tests: sync after the popup is closed, sync when the network is back, and the phone turned sideways.
- [x] 7. Privacy text for site icons, no store zip without the real settings, unused language functions deleted.

---

## Work list for 2026-12-30

On 2026-12-31 all 766 unit tests, the type check and all 66 browser tests pass, this work included, and the Android app compiles. The Android and the rules tests ran on 2026-12-31.

- [x] 1. An imported 2FA code joins the saved login of the same site and user name (`src/core/import-export.js`).
- [x] 2. OKey offers to save a login typed on a web page, and to update a changed password. Switch in Settings, on by default.
- [x] 3. No wait for the first two wrong PINs on a web page.
- [x] 4. The build is compressed and has no map files. The popup is 520 KB instead of 897 KB.
- [x] 5. Public pages for privacy, terms and account deletion. They appear once the owner details are filled in.
- [x] 6. The privacy text describes the save offer.
- [x] 7. Removed the step in the Cloudflare guide that could block sign-in.
- [x] 8. Unit tests for items 1, 2 and 5 (`tests/otp-join.test.js`, `tests/save-offer.test.js`, `tests/build-pages.test.js`).
- [x] 9. "Never" on the save offer, for sites where the user does not want it.
- [x] 10. "Undo" for 8 seconds after deleting one or many logins (`tests/undo-delete.test.js`).
- [x] 11. Browser tests on this work, 3 of them new. They found one bug: a very fast next page got no save offer.
- [x] 12. Android tests on this work, with the new one for item 13. **Done 2026-12-31.**
- [x] 13. Android: save a login typed in another app (`OKeyAutofillService.java`, `PendingSave.java`, `src/pwa/views-autofill.js`). Tested on an Android 16 emulator.

---

## Work list for 2026-12-31 (full test)

- [x] 1. Try to break the web app: 36 new browser tests for bad input, keyboard, full storage, broken server, two devices and four screen sizes.
- [x] 2. Fix what they found: 8 problems, listed in [HANDOFF.md](HANDOFF.md) under "Sixth part".
- [x] 3. The same for the Android app: 4 new tests, 2 problems fixed. OKey stays away from Android's own PIN screen now.
- [x] 4. Website addresses and folder names are encrypted in the cloud, on the disk and in the backup. Old vaults are converted by themselves.

---

## Decisions made (2026-12-21)

- **Single version number:** Picked `2.3.0` over `1.0.0`. Why: `src/core/constants.js` (`APP.VERSION`) was already at `2.3.0` and the product is OKey 2.x. `package.json`, `src/extension/manifest.json`, and `APP.VERSION` now match, guarded by `tests/version-sync.test.js`.
- **Vault health entry point:** Placed Vault health inside `Settings > Security` (showing live issue count) over adding a sixth icon button to the main list header. Why: the extension popup is 420 px wide and already holds logo, add, generator, settings, and account chip. A sixth button would crowd it.
- **Split OTP grouping:** `src/extension/content/split-otp.js` matches 4 to 8 contiguous empty single-digit boxes sharing a `parentElement`, or wrapped in individual sibling divs.
- **Rekey cloud strategy:** `CloudSync.rekeyCloud()` deletes `vault/meta`, recreates it with `mustNotExist: true`, pushes every re-encrypted record, and resets the sync cursor to `SYNC_EPOCH`. Why: `firestore.rules` refuses changing `salt` on an in-place update so a stale device cannot hijack a vault.
- **Account deletion safety order:** `reauthenticateUser()` runs first, then `CloudSync.deleteAccount()` (entries, settings, meta, user doc), then `deleteAuthUser()`, then local wipe. Why: if re-authentication fails or is cancelled, zero cloud or local data is lost. Google re-authentication inside the extension popup is blocked by MV3 CSP, so Google users are directed to the PWA for deletion.
- **Security email placeholder:** `SECURITY.md` uses `[REPLACE_WITH_SECURITY_EMAIL]` instead of inventing an email address.
- **Device ID tie-break field:** Added `updatedBy` to entry cleartext metadata (stored in `STORAGE_KEYS.DEVICE_ID`). Existing `firestore.rules` allows up to 20 keys on entries, and entries now send 11 keys.
- **Icon rendering script:** Added `scripts/render-icons.mjs` (`--check` verifies all 7 PNG icons exist; full run renders from `assets/okey-orb.svg` using installed headless Chrome).
- **CI bundle check:** Added a 900 KB limit check for `dist/extension/popup/popup.js` and `dist/pwa/_headers` check to `.github/workflows/ci.yml`.
- **Breach check privacy note:** `breachCheckEnabled` is device-only (default `false`). When turned on, only the first 5 characters of each password's SHA-1 hash are sent to `https://api.pwnedpasswords.com/range/` with `Add-Padding: true`.
- **Password history storage:** Kept encrypted inside each entry's payload, capped at `APP.MAX_PASSWORD_HISTORY` (10), and wiped when an entry is deleted.
- **Obsolete assets removed:** Deleted unreferenced `assets/icon-192.png`, `assets/icon-512.png`, and `assets/icon-512.webp`. Only `assets/okey-orb.svg` stays as the icon source.

---

## Work list for 2026-12-31 (review)

The review of that evening has 21 findings, see [review.md](review.md). The reviewer has not checked the fixes yet.

- [x] 1. The four "must do" findings: two open windows cannot destroy the vault or each other's changes, a full disk does not lock the user out, and a form saves only what was changed in it.
- [x] 2. The ten "worth noticing" findings: imports, the save offer, site icons, PIN steps, and `SECURITY.md`.
- [x] 3. The findings S1 to S4. S6 and S7 are in the lists below.
- [ ] 4. Approve three texts: the store sentence of S5, the store line for the `favicon` permission, and the new privacy sentence about site icons.
- [ ] 5. Run the Android tests again. The web part of the app changed, the Java part did not.

---

## 1. Needs owner involvement (manual tests, console, decisions)

### Autofill & Brave/Chrome check (full plan in [HANDOFF.md](HANDOFF.md) > Complete Manual Test Plan)
- [x] Run the "First steps on the personal laptop" in [HANDOFF.md](HANDOFF.md) (three installs that need the network). **Done 2026-12-24:** packages installed, Chrome type definitions on (0 errors), Capacitor on version 9 everywhere.
- [ ] Build, reload `dist/extension` on `chrome://extensions` or `brave://extensions`, and go through the "Autofill Check List" in [HANDOFF.md](HANDOFF.md).
- [ ] Run the extra checks added in [HANDOFF.md](HANDOFF.md) (LeetCode badge/unlock/auto-submit, reload guard, auto-detect & wildcard domains, 30-char cap, 32 KB attachment download, HIBP CORS #17, Rekey offline -> online retry, 1Password CSV without `OTPAuth`, Android APK sideload & `okey://` deep links, `Tab`/`Esc` focus trap).

### Real account and device verification
- [x] **Real cloud sync:** Sign in on both PWA and extension, add a login on one, verify it arrives on the other and appears under `users/<uid>/entries/...`. **Done 2026-12-24** with fake accounts, from web app to web app and from web app to extension.
- [x] **"Forgot your 24 words?" live:** Test with a throwaway account (it really deletes the cloud vault). **Done 2026-12-25** with an email account.
- [ ] **In-app account deletion live:** Test with a throwaway account. Email/password passed on 2026-12-24 and left nothing in the cloud. Google is still open.
- [x] **Rekey flow live:** Test with a throwaway account and confirm a second device restores with the new 24 words. **Done 2026-12-24.**
- [x] **Google sign-in inside extension:** Works since 2026-12-25, when Krishna signed in from the extension.
- [ ] **Autofill on ServiceNow and multi-match pages:** Check real sites with two saved logins on one host.
- [x] **Clipboard clear after popup closes:** Verify the worker offscreen document clears the clipboard. **Done 2026-12-24:** passes in a real browser (`tests/local/extension.test.mjs`). A packed extension is still B8 in review.md.
- [ ] **Phones and touch:** Verify long press, coarse pointer targets, and PWA install on real hardware.
- [x] **F60 screenshots:** Capture popup and phone screenshots if further design polish is needed. **Done 2026-12-24:** `tests/local/screens.mjs` takes them.

### Firebase and Google Cloud console (owner only)
- [x] Create Firestore database (region `asia-south1`). **Done 2026-12-24.**
- [x] Publish the updated `firestore.rules`. **Done 2026-12-24:** the live database refuses a PIN wrap and an oversized setting, which the old rules allowed. Publish again after every change to the file.
- [x] Enable Email/Password under Authentication. **Done 2026-12-24.**
- [x] Enable Google under Authentication. **Done**, checked on 2026-12-25.
- [ ] Add the PWA domain to Authorized domains, after the Cloudflare deploy.
- [ ] Set the app name to OKey under Google Auth Platform > Branding, so that Google's sign-in page stops saying `project-<number>`. Brand verification comes after the Cloudflare deploy.
- [x] Limit the browser web API key to Firebase APIs. **Done 2026-12-24:** Firebase's own list is kept, and OKey itself needs only Identity Toolkit and Token Service. Do not add a website limit without testing it: OKey sends no Referer, so the limit could block its own sign-in.
- Later, not needed for the release: Firebase App Check.
- [x] Google Cloud OAuth Web client for `https://fmegecgpmghgnlbjfanplfnmeoodkcpk.chromiumapp.org/`, with its id in `src/lib/firebase-config.local.js`. **Done**, accepted by Google on 2026-12-25.
- [ ] Before the release, delete the shared fake account of [HANDOFF.md](HANDOFF.md) and every other `@example.com` account from Authentication > Users.

### Repo and branch decisions
- [ ] Push the commits on `krishna/new-release` (only when you decide to). GitHub then runs its checks.
- [x] Decide on `krishna/backup/pwa-july-local` (commit `cbca596` mobile bottom nav from July): port the idea into `src/pwa/app.js` or delete the branch. **Done 2026-12-24:** dropped. It was a menu for the old Google Sheets version, and every button in it exists today except the removed dashboard. The branch label is deleted, the commit stays in `before-final`.
- [ ] Replace `[REPLACE_WITH_SECURITY_EMAIL]` in `SECURITY.md` with your real private contact email. (On hold, decided 2026-12-24.)
- [x] Check whether `background` clipboard clear permission (`clipboardRead` declined) stays as-is. **Done 2026-12-24:** it stays declined.

---

## 2. Milestone 1 remaining (security and trust)

- Later, not needed for the release: the badge under sticky headers. Look at it only if a real site refuses the badge there.
- [x] **Playwright / real-browser UI test for new flows:** Verify Vault health, breach check, password history, Rekey modal, Device list modal, Delete account modal, biometric unlock, diagnostics, item types, and PWA install/update banners in a real browser (keyboard Tab/Esc trap, focus return, double clicks). **Done 2026-12-24:** 14 web app and 8 extension tests, `npm run test:local`.

---

## 3. Milestone 2 (PWA and Android / Capacitor release)

- [ ] **Cloudflare Pages deploy:** Guide ready (`docs/cloudflare-pages.md`). Still open: deploy `dist/pwa` (`okey.pages.dev`) and verify `_headers` in live response headers.
- [x] **Store-grade manifest screenshots:** Add real desktop/mobile `screenshots` to `src/pwa/manifest.webmanifest`. Everything else in it is done. **Done 2026-12-24:** three pictures in `src/pwa/icons/`.
- [x] **Capacitor Android scaffold:** Installed `@capacitor/core`, `@capacitor/app`, `@capacitor/cli`, and `@capacitor/android`; ran `node scripts/setup-android.mjs --init`; added `okey://` deep-link intent filter and `android:allowBackup="false"` in `android/app/src/main/AndroidManifest.xml`; set `versionName "2.3.0"`; upgraded to Capacitor 9.2 and Gradle 9.8.2; built debug APK (`android/app/build/outputs/apk/debug/app-debug.apk`).
- [ ] **Signed APK and AAB:** Both build, tested with a throwaway key, and the app passes 10 tests on an Android 16 emulator. Still open: your own signing key ([docs/android-setup.md](docs/android-setup.md)) and a test on a real phone ([HANDOFF.md](HANDOFF.md) section B).
- [x] **Native secure storage and biometrics:** `OKeyNativePlugin.java` seals the vault key with an Android Keystore key that works only after a strong fingerprint or face check (Android 11 and newer, older phones keep the PIN). The check on a real phone is part of the sideload test below.
- [ ] **Store documents and assets:** Drafts written (`LICENSE`, `docs/privacy.md`, `docs/terms.md`). The pictures are in `docs/store/`. Still open: replace the placeholders.
- [ ] **Chrome Web Store pack:** Zip script (`scripts/package-extension.mjs`) and draft (`docs/chrome-web-store.md`) done. Pictures: `docs/store/chrome-*.png`. Still open: the upload.
- [ ] **Google Play pack:** Draft (`docs/google-play.md`) done. Still open: AAB, data safety form, content rating, privacy policy URL, and store listing upload.
- [ ] **Google Play testers:** A personal account made after 2023-11-13 needs a closed test with 12 testers for 14 days in a row before the app can be public. Start early, see [docs/google-play.md](docs/google-play.md).
- [ ] **Ship order:** Sideload APK first for testing, then publish to Google Play.

---

## 4. Milestone 3 (premium extras)

All code-level Milestone 3 items are completed in the third batch below. Live device testing (camera QR scan, screen readers, real WebAuthn hardware) stays in section 1 and section 2.

---

## 5. Engineering and cleanup

- [x] **Re-run `npm run test:rules` in CI or locally:** Verified `10 / 10` pass on Firestore emulator (`demo-okey`), including owner `delete` on `/users/{uid}` and `/users/{uid}/devices/{deviceId}` (after fixing bogus `POST` in `tests/rules/firestore-rules.test.mjs`).
- [x] **Clean up old planning docs:** Once confirmed you no longer need separate `todo.md`, `revamp.md`, `checklist.md`, or `HANDOFF.md` history, archive or trim them. **Done 2026-12-24:** `todo.md`, `revamp.md` and `checklist.md` are removed. Their open points were already here.

---

## 6. Out of scope for now

- SSO, SAML, SCIM, admin console, org policies, audit export, and compliance programs.
- Storing website passkeys.
- Native iOS app (PWA covers iOS for now).

---

## Done on 2026-12-21

- [x] Split code box detection and filling (`src/extension/content/split-otp.js`, wired into `content.js`, `tests/split-otp.test.js`).
- [x] Web-page badge updated to keyhole orb mark (`SVG_KEY` in `src/extension/content/content.js`).
- [x] Removed 4 unused logo SVGs (`assets/logo.svg`, `assets/okey-icon-maskable.svg`, `assets/okey-icon-tile.svg`, `assets/okey-mark.svg`).
- [x] Centered two-pane PWA toast on the right pane (`body.ok-has-split` in `src/ui/app-core.js` and `styles/nebula/screens.css`).
- [x] Unified version number to `2.3.0` (`package.json`, `src/core/constants.js`, `src/extension/manifest.json`, `tests/version-sync.test.js`).
- [x] Sync hardening: `updatedBy` device ID tie-break, `currentDocument.updateTime` compare-and-set on `vault/meta`, and 30-day tombstone pruning (`tests/sync-hardening.test.js`).
- [x] Vault Health dashboard (`src/core/vault-health.js`, `src/extension/ui/views-health.js`, `#/health` route, Settings row, `tests/vault-health.test.js`, `tests/views-vault-m1.test.js`).
- [x] Rekey vault screen with cloud meta delete-and-recreate (`openRekeyModal` in `views-vault.js`, `CloudSync.rekeyCloud`).
- [x] In-app account deletion screen with re-authentication before deletion (`openDeleteAccountModal` in `views-vault.js`, `firebase.js`, `cloud.js`, `cloud-sync.js`, `firestore.rules`).
- [x] Added `SECURITY.md`, `src/pwa/_headers` (copied in `build.mjs`), `scripts/checksums.mjs` (`npm run checksums`, `tests/checksums.test.js`), standalone `README.md`, and refreshed `docs/architecture.md`.
- [x] Combined all pending markdown items into this `BACKLOG.md`.

### Second batch on 2026-12-21

- [x] Added fake-DOM tests for `openDeleteAccountModal` (`tests/delete-account-ui.test.js`), CI popup bundle size check (900 KB cap in `.github/workflows/ci.yml`), and `scripts/render-icons.mjs`.
- [x] Upgraded `src/pwa/manifest.webmanifest` (`id`, `lang`, `dir`, `display_override`, `launch_handler`, `shortcuts`) and added offline, install, and SW update banners (`src/pwa/lib/pwa-ux.js`, `src/pwa/sw.js`, `src/pwa/app.js`, `src/pwa/app.css`, `tests/pwa-ux.test.js`).
- [x] Added read-only device list under `users/{uid}/devices/{deviceId}` (`firestore.rules`, `cloud.js`, `cloud-sync.js`, `cloud-sync-factory.js`, `views-vault.js`, `tests/device-list.test.js`).
- [x] Added opt-in HIBP k-anonymity breach check (`src/core/breach-check.js`, device-only `breachCheckEnabled` default off, Vault Health UI, `connect-src` CSP updates, `tests/breach-check.test.js`).
- [x] Added encrypted `passwordHistory` per entry (capped at 10, wiped on delete, collapsible Detail view, `tests/password-history.test.js`).
- [x] Removed obsolete unreferenced assets (`assets/icon-192.png`, `assets/icon-512.png`, `assets/icon-512.webp`).

### Third batch on 2026-12-21

- [x] Upgraded `src/extension/content/split-otp.js` for 4 to 8 single-digit boxes wrapped in individual sibling divs (`tests/split-otp.test.js`).
- [x] Added signed release checksum step using keyless Sigstore `cosign sign-blob` in `.github/workflows/release.yml`.
- [x] Added release pipeline (`.github/workflows/release.yml`) and `scripts/package-extension.mjs` (creates `dist/okey-extension-v2.3.0.zip`). Android APK/AAB step is documented for once `android/` exists.
- [x] Added WebAuthn PRF-extension biometric quick unlock (`src/core/biometric.js`, Settings toggle, Lock screen button, `tests/biometric.test.js`; PIN stays fallback; refuses devices without PRF).
- [x] Wrote secure sharing and emergency access design doc (`docs/sharing-design.md`).
- [x] Added more item types: `note`, `card`, `identity`, and size-capped `attachments` up to 32 KB total (`constants.js`, `schema.js`, `vault.js`, `vault-health.js`, `views-vault.js`, `tests/item-types.test.js`).
- [x] Added client-side 2FA QR image scanner using native `BarcodeDetector` (`src/core/qr-scan.js`, button in `renderEdit`, `tests/qr-scan.test.js`).
- [x] Added WCAG 2.2 AA contrast checker script (`scripts/check-contrast.mjs`, all 10 token pairs pass) and dynamic `aria-label` updates on reveal toggles.
- [x] Added lightweight i18n framework (`src/core/i18n.js`, `src/core/locales/en.js`, `tests/i18n.test.js`).
- [x] Added opt-in local diagnostics (`src/core/diagnostics.js`, `src/extension/ui/views-diagnostics.js`, `#/diagnostics`, device-only `diagnosticsEnabled`, `recordSyncError` wiring, `tests/diagnostics.test.js`).
- [x] Added 1Password CSV and KeePass CSV importers plus duplicate detection and merge UI (`src/core/import-export.js`, `views-vault.js`, `views-health.js`, `tests/duplicates-importers.test.js`).

### Fourth batch on 2026-12-21

- [x] Enabled TypeScript `checkJs` on `src/core/**/*.js`, `src/ui/route.js`, and `src/pwa/lib/native-bridge.js` (`tsconfig.json`, `npm run typecheck`, 0 errors). Also added entry attachment upload/download UI (`views-vault.js`, 32 KB max) and drafted `LICENSE`, `docs/privacy.md`, `docs/terms.md`, `docs/chrome-web-store.md`, and `docs/google-play.md`.
- [x] Added offline PWA + Android prep: `src/pwa/lib/native-bridge.js` (deep links, hardware Back button, secure storage hook, `tests/native-bridge.test.js`), `sw.js` maskable icon caching, standalone mobile meta tags in `src/pwa/index.html`, `capacitor.config.json`, `scripts/setup-android.mjs`, `docs/android-setup.md`, and `docs/cloudflare-pages.md`.

### Review fixes on 2026-12-21 ([old review](docs/archive/review-2026-12-21.md))

Fixed 26 of 28 findings (all 6 must-do, 13/14 worth-noticing, 7/8 worth-mentioning; 18/28 verified directly by tests). Added `tests/review-fixes.test.js` (`505/505` unit tests pass, `10/10` rules emulator tests pass, expanded `tsc --noEmit` 0 errors, Playwright Chromium `16/16` pass, 26 custom OKey Android icons/splashes rendered, Android debug APK rebuilt). Remaining: #17 (`host_permissions` after live Chrome CORS check). #28 was finished on 2026-12-24.
