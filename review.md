# Code Diagnosis Review

Date: 2026-12-21
Branch: `krishna/new-release`
Scope: All staged changes (95 files, +4667 / -167 lines).

## Verdict

6 must do, 14 worth noticing, 8 worth mentioning.
Not ready to ship yet: fix the 6 must do items first.

## Live checks run

- `npm test`: passed (480 of 480 tests passed, 0 failed).
- `npm run build`: passed (`dist/extension` and `dist/pwa` built cleanly).
- `npm run check:contrast`: passed (10 of 10 WCAG AA token pairs passed).
- `npm run typecheck`: passed (`src/core`, `src/ui/route.js`, and `src/pwa/lib/native-bridge.js` only).
- `node scripts/render-icons.mjs --check`: passed (7 icons present).
- `node scripts/checksums.mjs`: passed (53 entries written to `dist/SHA256SUMS.txt`).
- `npm run test:rules`: not tested (Firestore emulator was not run in this pass).
- Real browser UI click-through: not tested (code reading only, no browser session).

## How to use this checklist

Each finding has two ticks so you can track both work and proof separately:

- `- [ ] Worked on it` means the code fix has been written.
- `- [ ] Verified` means the fix was checked by a test or manual run.

---

## Must do

### 1. Vault list crashes on Notes, Cards without a number, and Identities without email or name

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:17`, `src/extension/ui/views-vault.js:63-74`
- **Problem:** Inside `subText(e)`, line 64 declares `const t = e.nickname || e.siteName || ''`. That local string hides the imported `t()` translation function from line 17. Lines 70 to 72 then call `t('type.note')`, `t('type.card')`, and `t('type.identity')`. JavaScript throws `TypeError: t is not a function` and crashes the vault list.
- **Example:** Add a Secure Note titled `Wifi` and return to the vault list. Rendering that row crashes because `t` is `'Wifi'`, not a function.
- **Suggested fix:** Rename `const t = ...` on line 64 to `const title = ...` and update line 67 to use `title`.
- **Verify with:** Add one Note, one Card without a card number, and one Identity with only a site name. Confirm the vault list renders all three rows without errors.

### 2. Rekey leaves the old biometric wrap active and causes an unreadable vault

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/vault.js:401-449`, `src/extension/ui/views-vault.js:1330-1379`
- **Problem:** `Vault.rekey()` creates a new DEK [data encryption key] and re-encrypts every entry under it. It never removes `STORAGE_KEYS.BIOMETRIC_CRED_ID` or `STORAGE_KEYS.BIOMETRIC_WRAPPED`, and it leaves `biometricEnabled` as `true`. On the next lock, biometric unlock unwraps the old DEK and passes it to `unlockWithDek()`. Every entry then fails to decrypt and is treated as unreadable.
- **Example:** Enable biometric unlock, run Rekey vault, lock the app, then tap Use biometric unlock. The vault opens empty with an unreadable items error.
- **Suggested fix:** In `Vault.rekey()`, remove `BIOMETRIC_CRED_ID` and `BIOMETRIC_WRAPPED` from storage inside the same update. In `openRekeyModal()`, set `biometricEnabled: false` via `saveSettings()` and tell the user to turn biometric unlock back on if they want it.
- **Verify with:** Unit test that sets fake biometric keys, runs `vault.rekey()`, and asserts both biometric storage keys are removed.

### 3. Rekey writes the new keys before the user confirms the 24 new recovery words

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:1351-1374`
- **Problem:** `openRekeyModal()` calls `await ctx.vault.rekey(pin.value)` immediately after checking the PIN. That saves the new salt, new DEK, and new recovery wrap before showing the 24 words. Because `openModal()` allows closing with `Esc` or clicking outside, closing the dialog early throws away the only copy of the new recovery words while the old words already stopped working.
- **Example:** Compare this with `openNewRecoveryKey()` in `src/extension/ui/views-vault.js:1121`. That modal keeps the old recovery key active until the user confirms the new words. `openRekeyModal()` does not.
- **Suggested fix:** Add a guard on the rekey modal after `rekey()` runs so `Esc` and backdrop clicks do not close it until the user confirms the words. Even better, split `vault.rekey()` into `prepareRekey()` and `commit()` just like `prepareRecoveryKey()`.
- **Verify with:** Trigger Rekey, press `Esc` before clicking `I saved the new words`, and confirm the vault either refuses to close or keeps the old keys active.

### 4. 32 KB attachments are silently dropped on save

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/schema.js:134-150`, `src/extension/ui/views-vault.js:691-699`
- **Problem:** The UI checks `used + file.size <= 32000` (`APP.MAX_ATTACHMENT_BYTES`). Base64 encoding rounds up to groups of 4 characters. `sanitizeAttachments()` estimates bytes using `Math.floor((dataBase64.length * 3) / 4)` and silently skips any file over 32000.
- **Example:** Confirmed with Node: a file of 31,999 bytes or 32,000 bytes produces 42,668 base64 characters. `Math.floor((42668 * 3) / 4)` is `32001`, which is greater than `32000`. The UI shows the file as attached, then `schema.js` drops it when saving.
- **Suggested fix:** Subtract base64 padding (`=` or `==`) before estimating decoded byte size in `sanitizeAttachments()`. For strict safety, use the same helper in `views-vault.js` so the UI and schema agree on the exact limit.
- **Verify with:** Unit test in `tests/item-types.test.js` that passes a 32,000-byte payload encoded in base64 and asserts it is kept instead of dropped.

### 5. Failed cloud replace after Rekey leaves normal Sync broken with `VAULT_EXISTS`

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:1355-1373`, `src/core/vault.js:441-446`, `src/core/cloud-sync.js:133-149`, `src/core/cloud-sync.js:242-244`
- **Problem:** If `ctx.cloudSync.rekeyCloud(ctx.vault)` fails (for example offline), the warning says: `Keep these new words and run Sync once online.` Normal `sync()` calls `_syncMeta()`, sees that `remote.salt !== local.salt`, and throws `VAULT_EXISTS`. Normal Sync can never fix this state, and there is no button to retry `rekeyCloud()`. Also, `rekey()` does not increment `STORAGE_KEYS.RECOVERY_VERSION`.
- **Example:** Go offline, run Rekey vault, come back online, and click Sync now. Sync fails permanently with `This account already holds a different vault.`
- **Suggested fix:** Save a local flag (for example `okey_rekey_cloud_pending`) before calling `rekeyCloud()`, and clear it only when `rekeyCloud()` finishes. When that flag is set, run `rekeyCloud()` on the next Sync or show a `Finish cloud rekey` button in Settings. Also increment `RECOVERY_VERSION` inside `rekey()`.
- **Verify with:** Simulate `rekeyCloud()` throwing a network error, then run `sync()` once online and assert the cloud meta and entries are replaced cleanly.

### 6. Biometric unlock switch shows ON on devices with no biometric credential enrolled

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/settings.js:20`, `src/core/settings.js:75`, `src/extension/ui/views-vault.js:965-983`, `src/extension/ui/views-vault.js:1318-1321`, `src/extension/ui/views-vault.js:1440-1443`
- **Problem:** `biometricEnabled` is in `BOOLEAN_KEYS` and is NOT in `DEVICE_ONLY`, so it syncs across devices through the cloud. `renderSettings()` reads `settings().biometricEnabled` instead of checking `hasBiometricUnlock(local())`. If a user enables biometric unlock on one device, another device displays the switch as ON even though it has no biometric key saved. Also, `resetVault()` and `openDeleteAccountModal()` keep `SETTINGS` while deleting `BIOMETRIC_CRED_ID` and `BIOMETRIC_WRAPPED`, leaving the switch stuck ON.
- **Example:** Turn on biometric unlock in the PWA and sync. Open the Chrome extension Settings. The biometric toggle shows ON even though the extension never enrolled a credential.
- **Suggested fix:** Add `'biometricEnabled'` to `DEVICE_ONLY` in `src/core/settings.js`. In `renderSettings()`, initialize the biometric switch from `hasBiometricUnlock(local())`. In `resetVault()` and `openDeleteAccountModal()`, also reset `biometricEnabled: false` (or wipe `SETTINGS`).
- **Verify with:** Unit test confirming `stripDeviceOnly({ biometricEnabled: true })` removes `biometricEnabled`, and Settings displays OFF when local biometric keys are absent.

---

## Worth noticing

### 7. Biometric unlock uses `location.hostname` as WebAuthn `rpId` in the extension popup

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/biometric.js:70`, `src/core/biometric.js:127`, `src/extension/ui/views-vault.js:965`
- **Problem:** `enableBiometricUnlock()` and `unlockWithBiometric()` default `rpId` to `globalThis.location?.hostname || 'localhost'`. In a Chrome extension popup (`chrome-extension://<id>/popup/popup.html`), `location.hostname` is the extension ID. Chrome WebAuthn typically rejects `chrome-extension://` origins with a `SecurityError` because the ID is not a valid registrable domain.
- **Note:** This was spotted by code reading and was not tested in a live Chrome extension popup.
- **Suggested fix:** Hide the biometric toggle in extension popup contexts until tested in real Chrome, or only offer biometric unlock in the PWA where `location.hostname` is an HTTPS domain.

### 8. Breach check saves full unsalted SHA-1 hashes locally and never prunes old ones

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/breach-check.js:50-85`
- **Problem:** `okey_breach_cache` stores `{ [fullSha1Hex]: { count, checkedAt } }` in plaintext local storage. Weak passwords can be recovered quickly from unsalted SHA-1 hashes if local storage is exposed. Also, entries for deleted or changed passwords stay in the cache forever after the 7-day TTL expires because old keys are never pruned.
- **Suggested fix:** Prune cache keys older than `CACHE_TTL_MS` and keys no longer present in live entries before saving `BREACH_CACHE`. Consider caching only in memory for the session, or encrypting the cache under the vault DEK.

### 9. Account deletion removes cloud data before deleting the Auth user

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:1435-1449`, `src/core/cloud-sync.js:168-175`
- **Problem:** `openDeleteAccountModal()` calls `ctx.cloudSync.deleteAccount()` (which permanently deletes entries, settings, meta, devices, and the user doc) before calling `deleteAuthUser()`. If `deleteAuthUser()` fails due to a network drop or `auth/requires-recent-login`, the cloud vault is already gone while the login account and local vault still exist. Also, pressing `Esc` during deletion closes the modal while the async work continues.
- **Suggested fix:** Keep the re-authentication step fresh, disable closing the modal while `busy === true`, and show clear recovery instructions if `deleteAuthUser()` fails after cloud deletion (for example: offer a `Retry account deletion` action).

### 10. `enableBiometricUnlock()` does not wipe `prfBytes` in a `finally` block

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/biometric.js:108-113`
- **Problem:** `prfBytes.fill(0)` runs after `await sealDek(...)` with no `try/finally`. If `sealDek()` throws, the raw PRF key bytes remain unzeroed in memory. (`unlockWithBiometric()` at lines 160 to 164 already uses `try/finally`.)
- **Suggested fix:** Wrap `deriveWrapKeyFromPrf` and `sealDek` in `try { ... } finally { prfBytes.fill(0); }`.

### 11. Split OTP polling marks boxes filled and stops before fetching or checking code length

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/content/content.js:794-806`
- **Problem:** In `startAutofillPolling()`, `splitBoxes.forEach((b) => guard.markFilled(b))` runs before `await fetchSecret(...)` and before `fillSplitOtpBoxes(...)` confirms the code length matches the box count. If the fetch fails or the code length does not match, the boxes are locked out and `endFillSession()` stops polling immediately.
- **Suggested fix:** Fetch the fresh code first, call `fillSplitOtpBoxes()`, and only mark the boxes filled if it returns `true`. Keep the polling lock via a local boolean while fetching so two ticks do not fetch at once.

### 12. Switching a Login to Note, Card, or Identity records the old password in `passwordHistory`

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/vault.js:552-555`, `src/extension/ui/views-vault.js:748-755`, `src/extension/ui/views-vault.js:502-519`
- **Problem:** When a user edits a Login and switches its type to Note, Card, or Identity, `renderEdit` sends `password: ''`. In `updateEntry()`, `e.password && updates.password !== e.password` triggers and appends the old password into `passwordHistory`. `renderDetail()` then shows a `Password history` section on a Note, Card, or Identity.
- **Suggested fix:** In `vault.js`, only append to `passwordHistory` when `merged.entryType === ENTRY_TYPES.PASSWORD` and `updates.password` is non-empty (or when `merged.entryType === e.entryType`).

### 13. Non-login items skip inline field error marking in the edit form

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:770-771`
- **Problem:** `markInvalid(siteName, ...)` only runs when `isLogin` is true. If a user leaves Site name empty on a Note, Card, or Identity, it skips inline highlighting and fails inside `ctx.vault.addEntry()` with only a toast message and no focus jump.
- **Suggested fix:** Validate title and required type fields with `markInvalid()` for Note, Card, and Identity before calling `addEntry()` or `updateEntry()`.

### 14. Attachment download calls `atob()` with no error handling

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:488-496`
- **Problem:** Clicking Download runs `atob(att.dataBase64 || '')` with no `try/catch`. A damaged or tampered `dataBase64` string throws an uncaught error and does nothing visible for the user.
- **Suggested fix:** Wrap the decode and blob download in `try/catch` and show `toast('Could not download attachment', 'error')` on failure.

### 15. `listDevices()` and `deleteDevices()` stop at 100 devices

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/cloud.js:322-336`
- **Problem:** Both methods make one request with `?pageSize=100` and ignore `nextPageToken` (unlike `deleteVault()` at lines 275 to 282). If an account ever has more than 100 device records, extra devices are hidden from the list and left behind during account deletion.
- **Suggested fix:** Reuse a pagination loop using `nextPageToken` in both `listDevices()` and `deleteDevices()`.

### 16. Deep links received while locked are silently dropped

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/pwa/app.js:38-42`
- **Problem:** `bindNativeDeepLinks()` only calls `setView(view, ...args)` when `ctx.vault?.isUnlocked()` is true. If a deep link like `okey://health` arrives while the app is locked, it is discarded instead of opening after unlock.
- **Suggested fix:** When locked, write the target hash via `history.replaceState(null, '', hashFor(view, args))` (or store a pending route) so `goHome()` opens it right after unlock.

### 17. Chrome extension manifest does not list `https://api.pwnedpasswords.com/*` in `host_permissions`

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/manifest.json:18`, `src/core/breach-check.js:12`
- **Problem:** `host_permissions` only lists `https://www.google.com/s2/favicons*`. The breach check fetches `https://api.pwnedpasswords.com/range/`. That works only while HIBP keeps permissive CORS headers. Not tested in live Chrome.
- **Suggested fix:** Test breach check inside a real loaded Chrome extension popup. Add `https://api.pwnedpasswords.com/*` only if CORS fails or you want explicit permission documentation.

### 18. Biometric unlock leaves the vault unlocked on the lock screen if `cacheDek()` throws

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-auth.js:474-485`
- **Problem:** If `ctx.vault.unlockWithDek(dek)` succeeds and `cacheDek(...)` throws right after, the `catch` block resets `busy = false` and shows an error while `ctx.vault` remains unlocked in memory on the lock screen.
- **Suggested fix:** Either call `ctx.vault.lock()` in the `catch` block when `cacheDek` fails, or treat `cacheDek` failure as non-fatal (warn and still navigate home).

### 19. 1Password CSV without an `OTPAuth` column falls back to the Chrome parser

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/import-export.js:239-241`
- **Problem:** `sniffFormat()` requires both `otpauth` and `title` in the CSV header to select `'1password'`. A 1Password CSV exported without an `OTPAuth` column falls back to `'chrome'`, which reads `r.name` instead of `r.title` and drops every item title.
- **Suggested fix:** Match `header.includes('title') && header.includes('url') && header.includes('username') && !header.includes('group')` as `'1password'`, or let Chrome require `name`.

### 20. `mergeDuplicateEntries()` can silently drop the duplicate password when history is full, and merge is not atomic

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/import-export.js:211-214`, `src/core/schema.js:99-105`, `src/extension/ui/views-health.js:116-127`, `src/extension/ui/views-health.js:190-194`
- **Problem:** `mergeDuplicateEntries()` appends `dup.password` to the end of `passwordHistory`. `sanitizePasswordHistory()` keeps `.slice(0, 10)` from the start, so when `primary` already has 10 history items, the duplicate's password is dropped. In `views-health.js`, if deleting a second duplicate fails after the first was deleted, the vault stays half-merged. Also, clicking `Turn on and check` twice quickly runs `saveSettings()` twice before `busy` is set inside `runCheck()`.
- **Suggested fix:** Prepend `dup.password` (or sort history newest-first before slicing) in `mergeDuplicateEntries()`, and use `ctx.vault.deleteEntries(ids)` for one atomic save when deleting merged duplicates. Add a local lock on the `Turn on and check` button.

---

## Worth mentioning

### 21. Repeated reveal, hide, and copy code for Card fields

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:423-466`
- **Problem:** Card number, CVV, and Card PIN repeat almost the same 14-line reveal/hide/copy block three times.
- **Suggested fix:** Extract a small `addSecretField(label, value, maskedText)` helper inside `renderDetail()` to remove about 30 repeated lines.

### 22. Near-duplicate CSV importers for 1Password and KeePass

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/import-export.js:133-176`
- **Problem:** `importOnePasswordCsv()` and `importKeePassCsv()` duplicate the same row mapping and TOTP parsing logic.
- **Suggested fix:** Share one small internal helper that accepts `{ totpColumn, urlKeys, tags }`.

### 23. Hardcoded English strings in `views-health.js`

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-health.js:38-85`, `src/core/locales/en.js:19-21`
- **Problem:** `src/core/locales/en.js` already defines `health.title`, `health.allClear`, and `health.issues`, yet `views-health.js` only uses `t('health.duplicates')`.
- **Suggested fix:** Replace the matching hardcoded strings in `views-health.js` with `t(...)` calls.

### 24. No filter chips for Notes, Cards, or Identities on the vault list

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:151-156`
- **Problem:** The vault list shows chips for `All`, `Logins`, `Auth`, `Favorites`, and folders, with no way to filter to Notes, Cards, or Identities.
- **Suggested fix:** Add filter chips when the vault contains at least one Note, Card, or Identity.

### 25. Health `issueCount` and `score` count reused passwords differently

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/vault-health.js:76-86`
- **Problem:** `issueCount` adds `reused.length` (number of password groups), while `score` penalizes `reusedEntries` (number of affected logins). Both numbers are valid on their own, so document or align them so users do not get confused.
- **Suggested fix:** Keep group count in the section header or note the difference in `views-health.js`.

### 26. Deprecated `COSIGN_EXPERIMENTAL: "1"` and system `zip` assumption in release automation

- [ ] Worked on it
- [ ] Verified
- **Where:** `.github/workflows/release.yml:40-41`, `scripts/package-extension.mjs:25`
- **Problem:** `COSIGN_EXPERIMENTAL: "1"` is no longer needed on cosign v2/v3 keyless signing. `scripts/package-extension.mjs` assumes the `zip` binary exists and throws a raw spawn error if missing.
- **Suggested fix:** Remove `COSIGN_EXPERIMENTAL` in `release.yml` when updating the workflow, and catch `ENOENT` in `package-extension.mjs` with a clear message.

### 27. `startFresh()` leaves old `/devices/*` docs behind, and `openDevicesModal()` does not guard null `ctx.cloudSync`

- [ ] Worked on it
- [ ] Verified
- **Where:** `src/core/cloud-sync.js:121-126`, `src/extension/ui/views-vault.js:1469`
- **Problem:** Starting fresh deletes the vault docs (`entries`, `settings`, `meta`) but keeps old device docs. `openDevicesModal()` calls `ctx.cloudSync.listDevices()` directly, which falls into the catch block with a raw `Cannot read properties of null` message if `ctx.cloudSync` is missing.
- **Suggested fix:** Call `deleteDevices(uid)` in `startFresh()` if available, and return early with a plain message in `openDevicesModal()` when `!ctx.cloudSync`.

### 28. `tsconfig.json` does not check UI files

- [ ] Worked on it
- [ ] Verified
- **Where:** `tsconfig.json:13-17`
- **Problem:** `npm run typecheck` checks `src/core/**/*.js`, `src/ui/route.js`, and `src/pwa/lib/native-bridge.js`, so UI files like `src/extension/ui/views-vault.js` are skipped. Type-checking `views-vault.js` would have caught Finding 1 (`t` shadowing) before running the app.
- **Suggested fix:** Gradually include `src/extension/ui/views-health.js`, `views-diagnostics.js`, and `views-vault.js` once JSDoc types are ready.

---

## Cleanup pass (`codebase-cleanup`)

### Proven unused in production (only referenced by tests)

| # | What and where | Proof it is unused in `src/` | Risk if deleted |
|---|---|---|---|
| 1 | `CloudSync.registerDevice` (`src/core/cloud-sync.js:154`) | Grep found only `tests/device-list.test.js:48,58` | caution: keep if planned for manual device rename or setup |
| 2 | `isNativeApp` (`src/pwa/lib/native-bridge.js:11`) | Grep found only `tests/native-bridge.test.js:4,27-29` | caution: keep if planned for Capacitor Android shell |
| 3 | `selectSecureStorage` (`src/pwa/lib/native-bridge.js:105`) | Grep found only `tests/native-bridge.test.js:8,85-92` | caution: keep if planned for Capacitor Android shell |
| 4 | `registerLocale`, `setLocale`, `getLocale`, `listLocales` (`src/core/i18n.js:12-34`) | Grep found only `tests/i18n.test.js` | caution: keep if translations are planned soon |

### Unproven, needs your eyes

- `assets/okey-orb.svg` is kept as the source for `scripts/render-icons.mjs`. The 7 deleted assets listed in `git status` have no remaining code references in `src/`, `scripts/`, or `tests/`.
- `src/core/adapters.js` added `export {};` for module typing under `tsconfig.json`. Safe to keep.

### Recommended cleanup plan

Do not delete items 1 to 4 until you decide whether those roadmap features ship in the next milestone. The real dead-code wins inside the diff are Findings 21 and 22 (about 60 lines removed with zero behavior change).

---

## Break-it checklist

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Fast actions | failed | `src/extension/ui/views-health.js:190` `Turn on and check` has no click lock during `saveSettings` |
| 2 | Cancel twice | failed | `src/extension/ui/views-vault.js:1351` rekey modal closes on `Esc` after new keys are already saved |
| 3 | Keyboard only | not tested | No browser session in this pass |
| 4 | Shown state vs real state | failed | `src/extension/ui/views-vault.js:966` biometric toggle reads synced setting instead of local credential |
| 5 | Every reader of every saved key | failed | `BIOMETRIC_CRED_ID`/`BIOMETRIC_WRAPPED` missed by `rekey()`; `biometricEnabled` synced across devices; `BREACH_CACHE` stores unpruned SHA-1 |
| 6 | Reused components | passed | By code reading: `renderEdit` and `openModal` build fresh DOM per open |
| 7 | Vault list (`renderVaultList`): loaded | failed | `src/extension/ui/views-vault.js:64` `t` shadows `t()` and crashes on Note/Card/Identity rows |
| 8 | Vault list (`renderVaultList`): failed | not tested | No unreadable-storage fault injection run in browser |
| 9 | Vault list (`renderVaultList`): empty | passed | By code reading: empty state renders cleanly |
| 10 | Vault list (`renderVaultList`): slow | not tested | Local reads are fast; no delayed mock for `chromeQueryMatches` |
| 11 | HIBP breach API (`api.pwnedpasswords.com`): loaded | passed | By code reading and `tests/breach-check.test.js` mock |
| 12 | HIBP breach API (`api.pwnedpasswords.com`): failed | passed | By code reading: `views-health.js:170` shows error and Retry button |
| 13 | HIBP breach API (`api.pwnedpasswords.com`): empty | passed | By code reading: `tests/breach-check.test.js` handles padded zero rows |
| 14 | HIBP breach API (`api.pwnedpasswords.com`): slow | not tested | Mock does not delay; live network not tested |
| 15 | Devices list (`openDevicesModal`): loaded | passed | By code reading and `tests/device-list.test.js` |
| 16 | Devices list (`openDevicesModal`): failed | passed | By code reading: shows error text in red (`views-vault.js:1485`) |
| 17 | Devices list (`openDevicesModal`): empty | passed | By code reading: shows `No devices recorded yet.` |
| 18 | Devices list (`openDevicesModal`): slow | not tested | Shows `Loading devices...`; delayed response not tested |
| 19 | Firestore rules (`firestore.rules`): emulator | not tested | `npm run test:rules` was not run in this pass |

---

## Suggested fix order

1. **Batch 1 (quick crashes and data loss, ~20 min):** Findings 1, 4, and 10.
2. **Batch 2 (rekey and biometric safety, ~45 min):** Findings 2, 3, 5, and 6.
3. **Batch 3 (sync, autofill, and UX edges, ~45 min):** Findings 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, and 20.
4. **Batch 4 (cleanup and polish, ~20 min):** Findings 21, 22, 23, 24, 25, 26, 27, and 28.
5. **Manual checks before release:** Findings 7 and 17 in a real loaded Chrome extension, plus `npm run test:rules`.
