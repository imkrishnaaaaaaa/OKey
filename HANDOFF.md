# OKey Handoff

"Your keys. Your galaxy. Sealed on this device before anything ever leaves it."

OKey is a zero-knowledge password and 2FA manager: a Chrome extension (MV3), a PWA and an Android app that share one core. Local-first, cloud sync optional, end-to-end encrypted (Argon2id PIN wrap, AES-256-GCM, 24-word recovery key). The cloud only ever sees ciphertext.

- Status date: `2026-12-31`
- Version: `2.3.0` (unified across `package.json`, `APP.VERSION` in `src/core/constants.js`, and `src/extension/manifest.json`)
- Active branch: `krishna/new-release`. The last commit is `0a2d1ea`. The full test of 2026-12-31 and its fixes came after it and are not committed yet.
- **Update every device that shares a vault.** Since 2026-12-31 the website and the folder are encrypted. A device with an older version still opens the logins, but shows no folders, and an edit there loses the folder.
- Single task backlog, with the progress counts: [BACKLOG.md](BACKLOG.md)
- Work laptop rule: nothing on this laptop may use an account, a key or a login over the network, and Krishna's own browser is not opened. On 2026-12-24 the tests used a separate test browser, a separate Android emulator and a fake Firebase on this laptop, with made-up accounts. Only packages and build tools were downloaded. `dist/` is built with the real Firebase settings, so load it only on the personal laptop.

---

## Verified Baseline (2026-12-25)

The table shows the code of 2026-12-25, and the signed release build is from 2026-12-24. The newest results are in "Seventh part" below.

| Check | Result |
|---|---|
| `npm test` | **716 / 716 pass** |
| `npm run typecheck` (TypeScript 6.0.3) | **0 errors** over every file in `src/`, with the real Chrome type definitions |
| `npm run check:contrast` | **10 / 10** WCAG 2.2 AA token pairs pass (min 4.5:1) |
| `npm run build` | Exit 0 (`dist/extension` and `dist/pwa`, **`src/lib/firebase-config.local.js`** picked up, gitignored) |
| `node scripts/render-icons.mjs --check` | `ok: 33 icons present` |
| `npm run package:extension` | Created `dist/okey-extension-v2.3.0.zip` |
| `npm run checksums` | Wrote 58 SHA-256 lines to `dist/SHA256SUMS.txt` |
| Popup bundle budget (`dist/extension/popup/popup.js`) | about `897,000` bytes (limit `921,600` bytes / 900 KB in `.github/workflows/ci.yml`) |
| Android builds | Debug APK, release APK and AAB build with Capacitor 9.2 and Gradle 9.8.2. The release was signed with a throwaway key |
| `npm run test:android` (Android 16 emulator, fake Firebase) | **11 / 11 pass** |
| `npm run test:local` (real browser, fake Firebase) | **27 / 27 pass**: 17 for the web app, 10 for the extension |
| `npm run test:rules` (Firestore emulator) | **10 / 10 pass**, 0 fail (owner `delete` on `/users/{uid}` and `/users/{uid}/devices/{deviceId}` verified). Fixed bogus `POST` in `tests/rules/firestore-rules.test.mjs`. |

---

## Remaining Work Checklist (personal PC + next agent)

Everything that a test browser, an emulator and made-up accounts can prove is done. The items below need a real phone, a real website, one of Krishna's accounts, a signing key, or a decision.

### Decisions

Decided by Krishna on 2026-12-31 and done: website addresses and folder names are encrypted in the cloud, on the disk and in the backup. See "Sixth part" below.

Decided by Krishna on 2026-12-24 and done: the privacy text describes the new site icons, the store zip is built on the personal laptop (the packaging script refuses a build without the real settings, so the GitHub release workflow stops there), and the four unused functions for a second language are deleted. `t()` in `src/core/i18n.js` stays, because three screens use it.

Still open:

1. **Owner name, start date and privacy page address** for `LICENSE`, `docs/privacy.md` and `docs/terms.md`. To be discussed later. The security email and the sticky header are on hold.
2. The `key` line in the manifest can only be checked at the first store upload.

### Shared fake account for live tests

Agents and devices use this account to test against the real Firebase. It was made on 2026-12-24 and holds two made-up logins, "Fake GitHub" and "Fake LeetCode". The password and the words are in git on purpose, because they protect nothing real.

| What | Value |
|---|---|
| Email | `okey-shared-test@example.com` |
| Password | `fake-iyxaTc5ZMtW5` |
| 24 recovery words | `mean imitate address fire diagram ten length aspect whisper system steak fence twice comic topple expose surround total attitude engage dust own birth grit` |
| PIN | None is shared. Each device picks its own when it restores |

To use it, the device needs the real settings in `src/lib/firebase-config.local.js`, which is not in git. Build, open the web app or the extension, press "Continue with email", sign in, and type the 24 words and a new PIN.

- **Never save a real password, name or email in this account.** Everyone who can read this repository can open it.
- **Do not run Delete account, Rekey, "Make new" recovery words or "Forgot your 24 words?" with it.** After any of them the values above stop working, or the other devices are locked out. For those tests make a new account like `okey-test-<random>@example.com`, and delete it from inside OKey at the end.
- If it stops working, make a new one and replace the values here. The password cannot be reset by email, because `example.com` has no mailboxes.
- Delete it in the Firebase console (Authentication > Users) before OKey is released.

### 0. First steps on the personal laptop

1. Run `npm ci`, then `npm test`. Nothing else has to be installed or upgraded first.
2. To repeat the browser and Android tests, follow [tests/local/README.md](tests/local/README.md).

### 1. Must run first before shipping or publishing rules
- [x] **Run Firestore rules emulator test:** `npm run test:rules` passed **10 / 10** (verified owner `delete` on `/users/{uid}` and `/users/{uid}/devices/{deviceId}` after fixing bogus `POST` in `tests/rules/firestore-rules.test.mjs`).
- [x] **Create/confirm local Firebase config:** `src/lib/firebase-config.local.js` exists, is gitignored (`.gitignore:30`, never committed), has 0 placeholders left, Google Client ID is set, and `npm run build` logs `firebase config: src/lib/firebase-config.local.js`.
- [ ] **Verify autofill on real sites:** The flows pass on test pages in a real browser. Real sites (Google, LeetCode, ServiceNow) are still open, see the Autofill check list below.
- [ ] **Verify real hardware and browser APIs:** WebAuthn PRF biometric quick unlock, camera/image QR scan (`BarcodeDetector`), screen reader pass, touch long-press targets, and PWA install/offline/update banners on phone and desktop.

### 2. Cloud, deploy, and store release (owner accounts needed)
- [x] **Firebase console, email part:** On 2026-12-24 the database (`asia-south1`), the current `firestore.rules` and Email/Password were live. A throwaway account passed 19 of 19 checks in a test browser: sign-up, sync between two devices, restore, rekey, account deletion, and seven requests that the rules must refuse. The extension also signed in and restored a vault.
- [x] **"Forgot your 24 words?" on the real Firebase:** passed on 2026-12-25 with a throwaway email account. The real breach service also answered in the popup, and the Android app synced the shared fake account.
- [ ] **Firebase console, Google part:** Google sign-in is on, and Google accepts the extension's client id and return address (checked on 2026-12-25). Krishna signed in from the extension once it was tried a second time. Still open: deletion of a Google account, and Google sign-in in the Android app.
- [ ] **Name on Google's sign-in page:** It says `project-<number>`, the default name of the Google project. Set the app name to OKey under https://console.cloud.google.com/auth/branding. Google may show the name only after it has verified the brand, which needs a public home page and privacy page, so this comes after the Cloudflare deploy.
- [ ] **Deploy PWA to Cloudflare Pages:** Follow [docs/cloudflare-pages.md](docs/cloudflare-pages.md) (`npx wrangler pages deploy dist/pwa --project-name=okey`). Add the live domain to Firebase Authorized domains. Do not limit the API key to a website, because OKey sends no Referer and could block its own sign-in. Confirm `_headers` is active with `curl -I`.
- [ ] **Test the Android app on a real phone:** It passes on an emulator. Follow [docs/android-setup.md](docs/android-setup.md): build the APK, do section B below, set up Google sign-in with the SHA-1 of your key, then make your signing key and the AAB.
- [ ] **Fill placeholders and capture store assets:** Replace `[REPLACE_WITH_SECURITY_EMAIL]`, `[REPLACE_WITH_OWNER_NAME]`, `[REPLACE_WITH_EFFECTIVE_DATE]`, and `[REPLACE_WITH_PRIVACY_URL]` in `SECURITY.md`, `LICENSE`, `docs/privacy.md`, `docs/terms.md`, `docs/chrome-web-store.md`, and `docs/google-play.md`. The pictures are ready in `docs/store/`.
- [ ] **Trigger first signed release workflow:** `.github/workflows/release.yml` starts on a `v*` tag, but it stops at the packaging step on purpose, because GitHub does not have the real Firebase settings. Build the zip on the personal laptop with `npm run package:extension`. A signed release from GitHub needs a decision about where those settings may live.
- [ ] **Upload store packs:** Submit Chrome Web Store zip ([docs/chrome-web-store.md](docs/chrome-web-store.md)) and Google Play AAB ([docs/google-play.md](docs/google-play.md)).

### 3. Optional follow-ups and repo cleanup
- [ ] **Sticky header badge trade-off:** Revisit only if real sites cause false covered-badge refusals under sticky headers.
- [x] **Old branch and planning docs:** Dropped and removed on 2026-12-24, see [BACKLOG.md](BACKLOG.md).

---

## Important Decisions and Guardrails (Do Not Break)

- **PIN wrap stays local:** `wrappedMaster` must never be written to Firestore or backups. Only the 24-word recovery wrap leaves the device.
- **Rekey never drops the old key early:** `Vault.prepareRekey().commit()` writes the new keys and the re-encrypted logins in one storage write, together with the old key sealed under the new one (`REKEY_PREVIOUS_KEYS`). `CloudSync.rekeyCloud()` first pulls, opens logins that other devices saved under the old key, and only then replaces the cloud copy and removes the old key. It refuses (`VAULT_EXISTS`) when the account holds a vault with an unknown salt.
- **Rekey cloud strategy:** `firestore.rules` refuses changing `salt` on an in-place update, so `rekeyCloud()` deletes `vault/meta` and recreates it with `mustNotExist: true`.
- **Meta is read on every sync:** an app that stays open during a rekey elsewhere must stop with `VAULT_EXISTS` before it uploads logins under the old key. Do not cache that check again.
- **A save checks the stored salt:** `Vault._persistNow()` refuses with "changed in another window" when the salt on disk is not its own. Without this, a second window writes logins that nothing can open.
- **Account deletion safety order:** `reauthenticateUser()` -> `CloudSync.deleteAccount()` (vault, devices, user doc) -> `deleteAuthUser()` -> local wipe. The dialog waits for a running sync, no new sync starts meanwhile, and Retry deletes the cloud data again because a sync in between may have uploaded it. Google re-authentication inside the MV3 extension popup is blocked by CSP, so `openDeleteAccountModal()` directs Google users to the PWA immediately.
- **Device-only settings:** `autoSubmitEnabled`, `autoFillSingleMatch`, `breachCheckEnabled`, and `diagnosticsEnabled` are stripped on remote merge (`DEVICE_ONLY` in `src/core/settings.js`). Cloud sync cannot turn them on silently.
- **HIBP breach check:** Default off. Sends only the first 5 characters of each password's SHA-1 hash with `Add-Padding: true`. Caches locally for 7 days. Clears cache and ignores late responses if turned off mid-flight.
- **Biometric / WebAuthn quick unlock:** Requires real WebAuthn PRF output to AES-GCM wrap the DEK (`src/core/biometric.js`). Copies the PRF buffer via `.slice()` before wiping. Refuses devices without PRF (no fake unlock gates). PIN remains the fallback.
- **Diagnostics:** Default off. Records sanitized error codes, counts, and byte sizes only. Never logs passwords, domains, usernames, tokens, or error bodies.
- **Encrypted fields in entry payload:** `passwordHistory` (max 10), `card`, `identity`, and `attachments` (max 3 files, 32 KB total) live inside the encrypted payload and are wiped in `tombstone()`. Non-login types (`note`, `card`, `identity`) are skipped in password-health scoring.
- **Single version:** `tests/version-sync.test.js` enforces that `package.json`, `APP.VERSION`, and `src/extension/manifest.json` stay equal (`2.3.0`).
- **Fake DOM test quirks (`tests/helpers.js`):** Setting `disabled` via attributes does not mirror `.disabled` property; `el.querySelector()` returns a truthy stub `El`. Set `el.disabled = true` directly and use `WeakMap` or `find()` where tests run under fake DOM.
- **Auto-lock follows the clock:** `src/ui/idle.js` compares the time, because timers stop while a device sleeps. Do not go back to one long `setTimeout`.
- **No vault key in web storage inside the Android app:** `src/pwa/app.js` skips the reload session there. `loggingBehavior` stays `none` in `capacitor.config.json`, because Capacitor would print the vault key and passwords to the phone's log.
- **Files go through `saveFile()`** (`src/ui/save-file.js`). A plain download link does nothing in the Android app.
- **The page and the Java code share names:** a test compares the methods the page calls with those in `OKeyNativePlugin.java`.
- **Android package ID:** `app.okey.vault` in `capacitor.config.json`. Confirm/change before the first Play Store upload.

---

## Work of 2026-12-24 (offline, not committed)

Each fix below has a test that failed before the fix. The rekey, merge and import problems could lose data.

| Area | What was wrong | Now |
|---|---|---|
| Rekey | A login or password that another device saved just before the rekey became unreadable. Closing the app between the two writes locked the whole vault. An open app on another device kept uploading under the old key. | See the rekey guardrails above. Tests: `tests/rekey-safety.test.js`. |
| Auto-submit | A `<button>` with no type counts as a submit button, so OKey pressed the eye icon beside the password box instead of "Sign in". | The words on the button decide. A button with unknown words counts only if it is the one submit button of the same form. |
| Split code boxes | With four PIN boxes and a six digit code, the page asked for the login's secret every half second (40 times in 20 seconds). | One try per set of boxes. |
| Autofill reach | Boxes in shadow DOM were not found, and a box was judged only once, when it appeared. | `src/extension/content/deep-dom.js` searches open shadow roots, and a box is judged again when the user clicks into it. |
| Vault health | A password counted as new after any edit, for example a changed note. | The age comes from the password history, or the creation date. |
| Merge duplicates | Merge failed for two exact copies, and dropped the second login's files, older passwords, address patterns and 2FA settings. | Both logins are saved in one step, and Merge refuses when the files or notes do not fit. |
| Import | A 1Password or KeePass CSV with `otpauth://` links was read as an authenticator file, so its passwords were skipped. A second account on the same site was refused. Bitwarden notes, cards and identities were skipped. | All come in. The second account gets its user name in the title. |
| Export | Cards and identities left the vault without their details, with no warning. | Bitwarden JSON holds them. The CSV export says what is not in it. |
| Account deletion | Retry skipped the cloud delete, although a sync in between could have uploaded the vault again. | Retry deletes it again. |
| Old session key | A saved session or fingerprint key from before a rekey opened a vault that looked empty. | It is refused and OKey asks for the PIN. |

`tests/fake-page.js` is a small fake web page that runs the real `content.js` in Node. Use it for every autofill change. It has no layout or CSS, so it does not replace the check in real Chrome.

---

### Second part: web app and Android app

The list of all 17 items is in [BACKLOG.md](BACKLOG.md). The ones that matter most for safety:

| Area | What was wrong | Now |
|---|---|---|
| Auto-lock | It used one timer. Timers stop while a phone or laptop sleeps, so the vault could still be open hours later. | The clock decides. Tests: `tests/idle.test.js`. |
| First visit | The page reloaded by itself when the service worker started, and emptied a half typed PIN or form. An update in one tab reloaded all tabs. | Only the tab where the user presses Reload does. Tests: `tests/pwa-ux.test.js`. |
| Files in the app | Backup, export and recovery word files were never saved in the Android app, but OKey said "saved". | "Save as" opens, and "saved" shows only after the file is written. Tests: `tests/native-app.test.js`. |
| Clipboard | A page in the background may not clear the clipboard, so a copied password stayed there. | It is cleared when the user comes back. In the app, the phone clears it. |
| Offline bar | It covered the Add and Settings buttons. | It pushes the page down. |

### Third part: real tests, two features, new look

The list is part 3 in [BACKLOG.md](BACKLOG.md), and the findings of the code review of that day are in [docs/archive/review-2026-12-24-second.md](docs/archive/review-2026-12-24-second.md). What to know before you change this code:

- **Filling in other Android apps.** `OKeyAutofillService` never sees a password. It offers one row, which opens `AutofillActivity`, OKey's own page with the normal lock screen. Only the browsers named in `LoginForm.java`, installed by the system or a store, may say which website is open. Any other app could lie about it, so there the user picks a login, and OKey remembers it for that package name and signing key.
- **Android adds its own guess.** A box with the type "visible password" gets the hint `passwordAuto` from Android, also when it is a user name box. `LoginForm.java` ignores that hint.
- **Two clears at once.** The extension clears the clipboard with a timer and a backup alarm. `clipboard-clear.js` runs one at a time, because the first to end closes the helper page of the other.
- **One PIN gate.** Every dialog that asks for the PIN uses `src/ui/pin-gate.js`, so all of them wait and warn before the vault is erased.
- **Unsaved forms.** A screen that can lose typed text calls `guardLeaving()`. All changes of screen go through `setView()`, which asks first.
- **Motion.** Only `transform` and `opacity` move, nothing loops while idle, and there is no blur behind cards. Lists play their entrance once. Keep it that way, because the old version redrew an invisible background 60 times a second.
- **Buttons get no click event.** `actionBtn()` calls its function without arguments. "Delete account" was dead because the event arrived in place of an optional argument.

### Fourth part: 2026-12-25

- **Clicks fell through OKey's panel.** Login pop-ups like the one on LeetCode set `pointer-events: none` on the body, and the panel took that over, so "Add new login" and "Close" did nothing. `content.css` now sets it back for everything OKey puts on a page. Any new box on a page needs the same.
- **Import from Google Authenticator.** `src/core/otp-migration.js` reads the `otpauth-migration://` link, which holds many accounts. Settings > Import 2FA codes takes it from the camera (Android app), from pictures, or as text. The 2FA box of one login takes a code with exactly one account.
- **Phone screens were 22 px too wide.** The slide of a screen change widened the page inside the Android app, and taps missed a little. `.pwa-shell` cuts it off now.
- **Messages that say what happens.** The unlock window on a page counts down after a wrong PIN. Google sign-in tells network trouble apart from a refusal and shows Firebase's short code.
- **Tests that failed at random** wait for the thing itself now, not for a fixed time.

### Fifth part: 2026-12-30

The unit and browser tests pass. The browser tests found one bug that the unit tests could not see: when the next page loaded very fast, it asked for the save offer before the worker had stored the login, so no offer showed. The worker now finishes storing first.

- **Imported 2FA codes join the saved login.** Before, "GitHub" from Google Authenticator became a second entry beside the login for `github.com`, and OKey never filled its code. `planOtpImport()` in `src/core/import-export.js` finds the one login with the same site and user name. It never replaces a key that is there, and when two logins fit it does not guess. Importing again moves entries of an earlier import into the login. `Vault.addEntries()` takes such changes as a second argument, so everything is one save.
- **OKey offers to save a typed login, or to update a changed password.** `content.js` notices the sign-in, and the worker compares it with the vault (`rememberTyped`, `offerDraft` and `saveDraft` in `service-worker.js`). The offer waits until the password box is gone, because the site may have refused the password. Typed logins stay in session memory for 10 minutes at most, and only while OKey is unlocked. The switch is Settings > Offer to save logins, on by default, and it stays on the device.
- **Saving a generated password on a "change password" page works now.** It failed before, because the login already existed.
- **Two wrong PINs on a web page are free.** From the third on the wait is 4, 8, 16 seconds and so on. The limit of 30 that erases the vault is the same.
- **The build is compressed and has no map files.** The popup went from 897 KB to 520 KB. `npm run watch` still makes map files. A stack trace from a release build is hard to read, so look for a bug with the watch build.
- **Public pages.** `build-pages.mjs` makes `privacy.html`, `terms.html` and `delete-account.html` for the web app from `docs/`. All three are left out today, because owner details are missing.

- **"Never" on the save offer.** It covers the whole site. `okey_never_save` holds hashes made with the vault's salt, so the list on disk names no site. A rekey changes the salt and so forgets the list. Turning the switch off and on also clears it. A password that OKey generated is always offered.
- **Undo after a delete.** The message stays for 8 seconds with an Undo button. `Vault.undoDelete()` gives the login a newer version than the delete, because the delete may be in the cloud already. Locking OKey ends it.

- **Saving a login typed in another Android app.** Android itself asks "Save to OKey?" after the login screen is gone. A yes opens OKey's own screen, which asks for the PIN and shows what will be saved. The password waits in `PendingSave.java`, in the memory of the app, for 10 minutes at most. It is never put in an Intent, because that passes through other parts of Android. In a known browser the website decides which login is updated. Any other app can only update the login that OKey filled there before, because an app can call itself anything. It passes on an Android 16 emulator: no, yes, and a changed password.

Known limit: a login from another site's entry is offered as a new login for this site.

Still to test on a real phone: type a login in an app that has none saved, answer "Save to OKey?" with yes, and check that the app gets it filled the next time. On a real site, lock OKey while an offer is open.

### Sixth part: 2026-12-31, full test of the web app

Two new test files try to break the web app: `tests/local/web-more.test.mjs` (24 tests) and `tests/local/web-cloud.test.mjs` (12 tests). What they and the look at the code found:

| Problem | Now |
|---|---|
| The arrow keys did not move through the list of logins | They do, also from a copy button in a row |
| A folder called "all", "favorites" or "card" showed the wrong logins | Any name works |
| After a typo in the repeat of a new PIN, the wrong digits stayed and the last box took no new one | The boxes are emptied |
| The cursor could jump back to the first PIN box while someone typed on a slow device | It stays |
| A 2FA link that counts up (`hotp`) was accepted, and its codes would always be wrong | It is refused, and an import says so |
| Recovery words with the numbers of a list ("1. word") were refused | They work |
| Any other message removed the Undo button before its 8 seconds were over | Both show |
| On a 320 px phone the auto-lock choices ran out of the card | They get their own line |

Import, search and opening stay quick with 2,000 logins (1.4 s, 0.1 s and 0.3 s on this laptop).

**Android.** Two problems came up there:

- OKey offered itself on Android's own "Re-enter your PIN" screen, and could have asked to save the phone's PIN. `LoginForm.java` now ignores every app that is signed with the key of the phone's system.
- With large text the label of the 2FA box ran out of the box. It is cut with dots now.

The other failures were weak spots in the tests. `input text` loses letters while OKey's row opens, so the tests look at the box and type again. Playwright's pictures of the web view squeeze the header. A picture taken by the phone itself shows it is fine.

**Website and folder are encrypted.** `META_KEYS` in `src/core/vault.js` no longer has them, and `payloadFields()` seals both. A vault of an older version is converted at the next unlock, and its cloud copy with the next sync. The conversion raises the version but keeps the date. On a tie the later date wins, so a real change that another device has not sent yet is not lost (`tests/sealed-names.test.js`). This was also checked with a real update of the Android app over an old vault.

### Seventh part: 2026-12-31, the review

A new review found 21 problems, and 18 are fixed ([review.md](review.md) names the files and tests of each). The other three wait for Krishna or the first store upload. What to know before you change this code:

- **Every change reads the disk first.** Two tabs, the service worker and the Android save screen each hold their own copy of the vault. `Vault.refreshFromDisk()` runs before each change and each sync, and when a window is shown again. Without it, an old copy wins and a new password is lost.
- **Keys are written only over their own salt.** `_assertSameKey()` runs in the same lock as the write. After a rekey the other windows are locked too.
- **A rekey raises the version but keeps the date**, like the conversion of an old vault. The date shows which copy the user changed last.
- **The edit form saves only what the user changed.** If another device changed the same field, OKey asks which version to keep.
- **Site icons come from Chrome's own store** (`favicon` permission). Its answer has no content type, so `favicons.js` looks at the first bytes.

| Check on this code | Result |
|---|---|
| Unit tests | 801 of 801 |
| Web app in a test browser | 56 of 56 |
| Extension in a test browser | 14 of 14 |
| Type check, contrast | 0 errors, 10 of 10 |
| Build and store zip | work, `popup.js` has 525,840 bytes |
| Android, Firestore rules | not run again. The rules did not change |

The Android tests were left out because the laptop had 1.4 GB of swap left and another emulator was running.

### Testing rules and lessons

Krishna works on this project on a work laptop, so tests must not touch his accounts or his own programs.

- Everything runs on this laptop, against the fake Firebase, with made-up `@example.com` accounts. The real Firebase needs his yes first, and then only throwaway accounts.
- Do not use an app or MCP server that is signed in to a Google account, and never add a Google account to an emulator.
- Make your own emulator. `Pixel_9` and `avanti_test` are his and stay off limits, and so are his Brave and Chrome.
- Keep the emulator off the internet during a test. Its Android image contains Google Play services, which can connect without an account. The runs of 2026-12-31 did not do this yet, so check first that OKey still reaches the fake Firebase.

These mistakes cost time, and each one has a rule that prevents it:

| Mistake | Rule |
|---|---|
| Three browser test files ran together on a busy laptop. The load went to 171 and tests timed out that pass alone | Run one browser test file at a time |
| A fake answer hid that Chrome sends site icons without a content type | Ask the real browser once before writing the fake |
| The emulator was started with the swap nearly full (25.5 of 26.6 GB), and everything timed out | Look at `sysctl vm.swapusage` and the load first. Run one heavy thing at a time |
| Behavior that an old test describes as intended was called a bug | Search the tests before calling something wrong |
| New tests looked for labels and buttons that do not exist | Read the real label or the test helper first |
| The helper that types the PIN could repeat for ever and hang a run | Give every retry a limit |
| `adb input text` lost letters while OKey's row opened | Read the box back and type again |
| The test browser and emulator were gone, because the temp folder had been cleaned | Check that they exist before planning a run |
| A squeezed header in Playwright's pictures looked like a bug in the app | Take a second picture with the phone itself before deciding |
| A fact about Android was squeezed into an approved privacy sentence and made it wrong | Leave approved legal text alone and give the new fact its own line |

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
- Deleted 7 unreferenced assets (`assets/logo.svg`, `assets/okey-mark.svg`, `assets/okey-icon-tile.svg`, `assets/okey-icon-maskable.svg`, `assets/icon-192.png`, `assets/icon-512.png`, `assets/icon-512.webp`). `assets/okey-orb.svg` and `assets/okey-app.svg` remain.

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
| `krishna/new-release` | Current active work. |
| `krishna/okey/release` | The autofill fixes of 2026-12-19 (`6e23761`), all contained in `krishna/new-release`. |
| `before-final` (local) | Points to `cbca596` from 2026-07-05, the old menu for the Google Sheets version. `origin/before-final` is the November work. |
| `main`, `master` | Old commits. |

---

## Complete Manual Test Plan (Brave / Chrome, Android Phone, Cloud)

Run these tests in order before tagging `v2.3.0`. Use a **throwaway account** for any destructive cloud check.

Automatic tests cover much of this on made-up pages and with a fake cloud. If time is short, do what they cannot: real websites (LeetCode, Google, ServiceNow, one built with web components), a real phone with its camera and fingerprint, a Google account, an iPhone, and a screen reader.

### A. Extension in Brave / Chrome (`dist/extension` reloaded on `brave://extensions`)
- [ ] **Settings check:** Popup -> Settings -> confirm **Auto-submit after fill** is ON (old installs saved `false`).
- [ ] **LeetCode login:** Confirm lock badge sits vertically centered on input, clicking while locked opens PIN iframe with NO Submit button, typing 4th digit auto-submits, wrong PIN shows error and slows retry, correct PIN opens saved logins and fills/submits (unless LeetCode shows a disabled/CAPTCHA-gated button).
- [ ] **Extension reload guard:** Keep a page open, reload OKey on `brave://extensions`, click the in-page badge, confirm toast says `"OKey was updated. Reload this page to use autofill."` with zero uncaught `sendMessage` console errors.
- [ ] **Auto-detect & wildcards:** Open any HTTPS site -> Add item -> confirm Site name & Domain auto-fill, Site name caps at 30 chars, and saving `www.example.com/*` matches sub-pages.
- [ ] **Keyboard & PIN navigation:** Check gap click focuses first empty PIN cell, `ArrowLeft`/`ArrowRight` moves between cells, `Enter` submits, `Escape` closes dropdown without closing parent modal, `Escape` closes in-page picker/unlock iframe, and `Escape` goes back on right-pane views.
- [ ] **Item types & attachments:** Add a Note, an empty Card, an empty Identity, and a Login with a 32,000-byte attachment. Confirm all render in list, filter chips (`Notes`, `Cards`, `Identities`) work, card secret reveal/copy works, and attachment downloads cleanly.
- [ ] **Breach check in the popup (B9 in [the review of 2026-12-24](docs/archive/review-2026-12-24-second.md)):** On 2026-12-24 the service allowed requests from any site (`access-control-allow-origin: *`), so no permission should be needed. Turn on Breach check in Vault health and verify `https://api.pwnedpasswords.com/range/` succeeds without CORS errors. Add `host_permissions` entry only if blocked.
- [ ] **Vault health & duplicates:** Confirm `Duplicate logins` merge keeps unique tags/notes/custom fields and prepends duplicate password to history. Double-clicking `Turn on and check` sends only one run.
- [ ] **1Password / KeePass CSV import:** Import a 1Password CSV without an `OTPAuth` column and confirm titles are preserved.
- [ ] **Eye icon and shadow DOM (2026-12-24):** On a login page with an eye icon in the password box, confirm "Sign in" is pressed and the password stays hidden. On a site built with web components (Reddit's login is one to try), confirm the lock icon shows and both boxes fill.
- [ ] **Merge duplicates and import (2026-12-24):** Import a real 1Password CSV that has 2FA links and compare the number of logins. Import a Bitwarden JSON with a card and a note. Merge two copies of one login and check the files and old passwords are there.
- [ ] **Rekey flow (offline -> online):** Disconnect network, run Rekey, press `Esc` before confirming words (old PIN/words must still work). Rekey again and confirm words; confirm offline warning shows; reconnect and click **Sync now** (must finish rekey instead of failing with `VAULT_EXISTS`).
- [ ] **Biometric in extension popup (item 7 in [docs/archive/review-2026-12-21.md](docs/archive/review-2026-12-21.md)):** Confirm biometric toggle is hidden in the extension popup (shown only in the PWA).
- [ ] **Screen reader & keyboard focus trap:** Tab through open modals (must stay trapped inside), press `Escape` (focus must return to the opening button).

### B. Android APK Sideload Test (`android/app/build/outputs/apk/debug/app-debug.apk`)
- [ ] **Install & icon/splash:** Copy APK to phone, install, verify OKey orb launcher icon (round & adaptive) and `#F5F5F7` splash screen display cleanly.
- [ ] **First launch & offline unlock:** Create vault, confirm 24 words, lock app, reopen, unlock with PIN.
- [ ] **Hardware Back button:** Open modal -> Back closes modal; open Settings/Detail -> Back returns to list; on Home -> Back minimizes app. While the 24 words are shown, Back minimizes and the words are still there after reopening.
- [ ] **Auto-lock after sleep (2026-12-24):** Set auto-lock to 30 seconds, unlock, switch the screen off for 2 minutes. The app must show the lock screen, with no glimpse of the list.
- [ ] **Fingerprint (2026-12-24, Android 11 or newer):** Turn on Biometric unlock in Settings, lock, unlock with a finger. Cancel once and use the PIN. Then add a new fingerprint in the phone settings: OKey must say the fingerprints changed and ask for the PIN.
- [ ] **Saving files (2026-12-24):** Save an encrypted backup. The name must be `okey-backup.json`, not `okey-backup.json.txt`. Restore it on another device. Close "Save as" once without saving: no "saved" message may show.
- [ ] **Clipboard (2026-12-24):** Copy a password. The preview must show dots. Paste it in another app, wait for the time in Settings, and paste again: nothing may come out.
- [ ] **Screenshots (2026-12-24):** A screenshot is refused, and the list of recent apps shows an empty card for OKey.
- [ ] **Sign-in (2026-12-24):** Connect with email in Settings, then with Google after the setup in [docs/android-setup.md](docs/android-setup.md). Delete a throwaway Google account from inside the app.
- [ ] **Fill in another app (2026-12-24):** Settings > Fill in other apps > on. Open an app with a login, tap the box, tap "Fill with OKey", unlock, pick the login. The second time only that login is offered. In Chrome, first turn on Settings > Autofill services > Autofill using another service, and check that a look-alike website gets no offer.
- [ ] **Camera (2026-12-24):** Add a login > Scan with camera, and scan a 2FA code from a screen. Then Settings > Import 2FA codes > Scan with camera, and scan the export of Google Authenticator from another phone. The first time Google Play downloads the scanner. This was not tested on the emulator.
- [ ] **Themed icon and dark mode (2026-12-24):** Switch on themed icons and dark mode. The icon must be the keyhole, and the status bar icons must stay readable.
- [ ] **Deep links (`okey://`):** Test `adb shell am start -a android.intent.action.VIEW -d "okey://health" app.okey.vault` while unlocked AND while locked (should open Health after unlock).
- [ ] **Touch targets & safe areas:** Verify long-press row selection, bottom/top notch padding, and offline/install banners.
- [ ] **Backup disabled check:** Confirm Android settings/Auto Backup does not back up OKey app data (`android:allowBackup="false"`).

### C. Live Cloud & Throwaway Account Tests (after publishing `firestore.rules`)
- [ ] **Publish rules first:** `firebase deploy --only firestore:rules` (local emulator already passed `10/10`).
- [ ] **Two-device sync:** Sign in on PWA + extension with same throwaway account; add/edit/delete on one and confirm sync on the other.
- [ ] **Rekey with two devices (2026-12-24):** Add a login on device B and sync it. On device A, without syncing first, run Rekey. Confirm the login from B is on A and opens. Then use B: it must say "This account has a different vault" and upload nothing.
- [ ] **Device inventory:** Open Settings -> Devices -> confirm both devices appear with `This device` badge.
- [ ] **Google sign-in in extension:** Verify OAuth popup works with `GOOGLE_EXTENSION_CLIENT_ID` in `src/lib/firebase-config.local.js`.
- [ ] **Forgot 24 words / Start fresh:** Test offline reset AND signed-in full reset + `Reset this device only & sign out` on throwaway account.
- [ ] **In-app account deletion:** Test Email/Password deletion (check `Esc` blocked while busy, verify cloud vault + devices + user doc + Auth user deleted). Confirm Google user in extension popup sees the PWA notice.
- [ ] **PWA WebAuthn biometric quick unlock:** On a real HTTPS phone/laptop supporting PRF, enable biometric unlock, lock, unlock with fingerprint/face, run Rekey, and verify biometric resets to OFF cleanly.
- [ ] **Cleanup:** Delete throwaway test accounts from Firebase Authentication > Users.

### D. Web app (`dist/pwa` over https, 2026-12-24)
- [ ] **First visit:** Open the app in a private window and type a PIN at once. The page must not reload by itself.
- [ ] **Offline bar:** Switch the network off. The bar pushes the page down, and Add and Settings still work. Check a phone width and a wide window.
- [ ] **Update with two tabs:** Deploy a new build with two tabs open and a half filled login in one. Press Reload in the other. The half filled login stays.
- [ ] **Sleep:** Unlock, close the laptop for longer than the auto-lock time, open it. OKey is locked within 10 seconds.
- [ ] **Clipboard:** Copy a password, stay in another tab until the time in Settings is over, come back. The clipboard is empty.
- [ ] **iPhone:** Safari shows how to add OKey to the home screen, and "Not now" is remembered.
- [ ] **Connect later:** Make a vault with "Use OKey offline for now", then connect it with email in Settings.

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
npm run test:local        # real browser, see tests/local/README.md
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
| `types/browser.d.ts` | Browser features the type checker does not know |
| `tests/local/` | Tests in a real browser and on an Android emulator, with a local fake Firebase. `screens.mjs` takes the store pictures |
| `docs/store/` | Pictures for the Chrome Web Store and Google Play |
| `assets/okey-orb.svg`, `assets/okey-app.svg` | Logo and app icon. `scripts/render-icons.mjs` draws all icon files from them |
| `src/ui/pin-gate.js` | The one place that tries a PIN, counts, waits and warns |
| `OKeyAutofillService.java`, `LoginForm.java`, `src/pwa/views-autofill.js` | Filling in other Android apps |
| `PendingSave.java` | Holds a login typed in another app until the user saves it |
| `src/pwa/lib/qr-reader.js` | Reads a QR code from a picture where the browser cannot |
| `tests/fake-page.js`, `tests/content-page.test.js` | Fake web page, and the real autofill script running on it |
| `src/core/i18n.js`, `src/core/locales/en.js` | Lightweight i18n helper and English catalog |
| `src/core/qr-scan.js` | Native `BarcodeDetector` `otpauth://` QR reader |
| `src/core/otp-migration.js` | Reads Google Authenticator's export code with many accounts |
| `src/extension/lib/generated-draft.js` | Holds a generated or typed login for up to 10 minutes, until the user saves it |
| `tests/fake-worker.js` | Runs the real service worker in Node with a fake Chrome |
| `build-pages.mjs` | Makes the public privacy, terms and delete-account pages from `docs/` |
| `src/core/import-export.js` | Importers (OKey, Chrome, Bitwarden, LastPass, Zoho, 1Password, KeePass, otpauth) + duplicate finder/merge |
| `src/extension/content/content.js`, `split-otp.js`, `submit-button.js`, `deep-dom.js` | Autofill badge, fill session, split OTP boxes, which button to press, search in shadow DOM |
| `src/extension/ui/views-vault.js` | List, detail, edit (item types, QR, attachments), generator, settings, modals |
| `src/extension/ui/views-health.js`, `views-diagnostics.js` | Vault health + duplicates + breach check, diagnostics screen |
| `src/pwa/lib/pwa-ux.js`, `src/pwa/lib/native-bridge.js` | Offline/install/SW-update banners, Android Back button and `okey://` links |
| `src/core/native.js`, `android/app/src/main/java/app/okey/vault/OKeyNativePlugin.java` | Is this the Android app, and the Java code for fingerprint, "Save as", clipboard and Google sign-in |
| `src/ui/save-file.js` | Gives the user a file, in the browser and in the app |
| `src/ui/idle.js` | Auto-lock by the clock |
| `scripts/progress.mjs` | Writes the progress table in `BACKLOG.md` (`npm run progress`) |
| `firestore.rules`, `tests/rules/firestore-rules.test.mjs` | Cloud security rules and emulator tests |
| `capacitor.config.json`, `scripts/setup-android.mjs` | Ready-to-sync Android Capacitor config and setup checker |
| `scripts/package-extension.mjs`, `scripts/checksums.mjs`, `scripts/check-contrast.mjs`, `scripts/render-icons.mjs` | Release zip, SHA-256 checksums, WCAG AA contrast check, icon verifier/renderer |
| `.github/workflows/ci.yml`, `.github/workflows/release.yml` | CI checks (tests, types, contrast, Firestore rules, 900 KB popup limit) and Sigstore-signed release workflow |
| `docs/architecture.md`, `docs/sharing-design.md`, `docs/android-setup.md`, `docs/cloudflare-pages.md` | Architecture, sharing design, Android build, and Cloudflare deploy guides |
| `LICENSE`, `SECURITY.md`, `docs/privacy.md`, `docs/terms.md`, `docs/chrome-web-store.md`, `docs/google-play.md` | Security/legal/store drafts (contain `[REPLACE_WITH_...]` placeholders) |
