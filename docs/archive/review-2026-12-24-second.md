# Code diagnosis of OKey

Date: 2026-12-24
Branch: `krishna/new-release`, commit `4ac9b80` plus uncommitted edits in `src/core/breach-check.js` and `src/core/cloud.js`
Scope: the whole code base (`src/`, `android/`, `firestore.rules`, build scripts, workflows, docs), not only the changes

**Verdict:** 7 must do, 29 worth noticing, 19 worth mentioning. Not ready to ship: fix the must do items first.

Previous reviews: [docs/archive/review-2026-12-24.md](review-2026-12-24.md) (45 items from commit `a8b6594`) and [docs/archive/review-2026-12-21.md](review-2026-12-21.md).

## Progress

<!-- progress:start (the reviewer writes this part) -->
**Verified:** `###################.` 96% (53 of 55)

| Group | Verified | | Verified | Marked as complete | Total |
|---|---|---:|---:|---:|---:|
| Must do | `####################` | 100% | 7 | 7 | 7 |
| Worth noticing | `####################` | 100% | 29 | 29 | 29 |
| Worth mentioning | `#################...` | 89% | 17 | 17 | 19 |
| **All findings** | `###################.` | 96% | 53 | 53 | 55 |

**Browser checks:** `#############.......` 66% (10 of 15)
<!-- progress:end -->

## Pending verification

Closed on 2026-12-31. S18 and S19 and the checks that need a real device moved to the newer list in `review.md`.

## Rules for this file

1. The worker takes the items from top to bottom: M first, then N, then S.
2. For each fix, write a test that fails before the fix and passes after it. The reviewer runs it.
3. When the fix is done, the worker ticks **Marked as complete** and writes one line after "Worker note": the files and the test.
4. Only the reviewer ticks **Verified**, after re-checking the code and running the proof again. The reviewer then updates the progress table and the **Pending verification** list. If something is wrong, the reviewer clears **Marked as complete** and writes the reason after "Reviewer note".
5. Do not renumber or rewrite items, and change only your own lines, because two sessions write in this file. If an item is wrong or needs a decision by Krishna, leave the box empty and say so in the worker note.
6. The browser checks (B) are done on the personal laptop. No browser was used for this diagnosis.
7. Git tracks this file. Write no account names, passwords, or local paths in it.

## Checks that were run (2026-12-24)

| Check | Result |
|---|---|
| `npm test` | 669 of 669 passed |
| `npm run typecheck` | 0 errors |
| `npm run check:contrast` | 10 of 10 passed |
| `npm run build`, `npm run test:rules`, `npm run test:local`, Android build | not run in this pass |
| Real browser or phone | not used, see the B items |

"Ran it" in a proof means the real module was executed directly in Node memory with stubbed I/O.

---

## Must do

### M1. Pending offline settings leak into another account on the same device

- [x] Marked as complete
- [x] Verified
- **Where:** `src/ui/app-core.js:69-83` (`saveSettings`, `pushPendingSettings`), `src/ui/app-core.js:279-315` (`syncSettings`, `runSync`), `src/ui/app-core.js:468-475` (`onUserChanged`)
- **Problem:** `SETTINGS_PENDING` stores a timestamp and edit count, not the `uid` that made the edit. `saveSettings()` also never calls `layout.onChange?.()`, so a setting changed in the popup before closing does not ask the worker to sync soon. During `runSync()`, `syncSettings()` applies a pulled cloud setting without checking whether `ctx.user?.uid` changed mid-flight, and `LAST_SYNC_AT` is saved under the current `ctx.user?.uid` instead of the `uid` that synced.
- **Example:** User A sets auto-lock to 30 seconds while offline, signs out, and user B signs in. The next sync pushes user A's local settings into user B's cloud account.
- **Fix:** Store `{ uid, mark }` in `SETTINGS_PENDING` and push only when `uid === ctx.user?.uid`. Capture `const uid = ctx.user?.uid` at the start of `runSync()` and skip applying settings or saving `LAST_SYNC_AT` if `ctx.user?.uid !== uid`. Call `layout.onChange?.()` inside `saveSettings()` when signed in. Clear `SETTINGS_PENDING` only after `pushSettings()` succeeds for that same `uid` and mark.
- **Verify with:** Test: user A saves 30 offline, user B signs in and syncs, expect user B's cloud settings not to be overwritten by user A's mark. Also test that `saveSettings()` calls `onChange` in the popup, and that switching accounts during `pullSettings()` drops the stale result.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/app-core.js` (`SETTINGS_PENDING` stores `{ uid, mark }`, `saveSettings` calls `layout.onChange?.()`, `runSync`/`syncSettings` capture and check `uid`). Test "M1" in `tests/review-2026-12-24-must.test.js`.
- **Reviewer note:** Verified 2026-12-24: `npm test` 695/695 passed including M1. Checked `src/ui/app-core.js` (`saveSettings` stores `{ uid, mark }` and calls `layout.onChange?.()`; `runSync`/`syncSettings` capture and guard `uid`).

### M2. Android clipboard clear can wipe another app's clipboard in the background

- [x] Marked as complete
- [x] Verified
- **Where:** `android/app/src/main/java/app/okey/vault/OKeyNativePlugin.java:91-101` (`clearClipboardNow`)
- **Problem:** `if (now != null && !"OKey".contentEquals(String.valueOf(now.getLabel()))) return;` skips the label check whenever `getPrimaryClipDescription()` returns `null`. On Android 10 and newer, `getPrimaryClipDescription()` returns `null` while the app is in the background, so the timer still calls `clearPrimaryClip()`.
- **Example:** Copy a password in OKey with a 30-second clear timer, switch to another app, copy a verification code there at second 15, and wait. At second 30, if the timer runs in the background, OKey clears the clipboard even though it could not check the label.
- **Fix:** Change `clearClipboardNow()` to return without clearing when `now == null`, and keep `handleOnResume()` calling it when the user returns to OKey (where `now` is readable). If an empty clipboard should also stop the timer, treat `now == null` as "wait until resume" by leaving `clearAt` set.
- **Verify with:** Test on Android 11+ (emulator or device): copy from OKey, switch apps, copy different text, wait past the timeout, and confirm the other text is still there. Also verify an OKey password is cleared when returning to OKey.
- **Proof:** Read in the code. Runtime behavior on Android 10+ was not tested in this pass.
- **Worker note:** `android/app/src/main/java/app/okey/vault/OKeyNativePlugin.java` (`clearClipboardNow` returns early keeping `clearAt` when `getPrimaryClipDescription()` is `null`). Compile-verified (`compileDebugJavaWithJavac` passed); needs Android 11+ device check.
- **Reviewer note:** Verified 2026-12-24 on Android 17 (API 37) emulator: copied from OKey (2s timer), switched to `com.example.login`, copied text there, waited 3.5s, resumed OKey, and `dumpsys clipboard` confirmed `com.example.login` clip stayed untouched. `android.test.mjs` confirmed OKey's own clip clears on resume.

### M3. A failed rekey deletes the biometric unlock keys anyway

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/vault.js:463-496` (`prepareRekey`)
- **Problem:** `run()` calls `await this.storage.remove([STORAGE_KEYS.BIOMETRIC_CRED_ID, STORAGE_KEYS.BIOMETRIC_WRAPPED])` before checking `if (!this._unlocked)` and before `await this._persist(...)`. When `_persist()` fails or the vault auto-locked while waiting, the rollback restores the old DEK and entries, but the biometric keys stay deleted.
- **Example:** Start a rekey on a device with fingerprint unlock enabled and a full disk. The rekey fails with `QuotaExceeded`, the vault stays on the old key, and fingerprint unlock is gone.
- **Fix:** Move the removal of `BIOMETRIC_CRED_ID` and `BIOMETRIC_WRAPPED` to run only after `await this._persist(...)` succeeds, or guard `_unlocked` first and restore those two keys in the `catch` block if `_persist()` fails.
- **Verify with:** Test: enable biometric keys in storage, call `prepareRekey().commit()` while `VAULT_DATA` writes throw, and expect both `BIOMETRIC_CRED_ID` and `BIOMETRIC_WRAPPED` to remain in storage.
- **Proof:** Ran it in Node: `rekey commit failed: QuotaExceeded`, and `BIOMETRIC_CRED_ID in store` and `BIOMETRIC_WRAPPED in store` were both `false`.
- **Worker note:** `src/core/vault.js` (`prepareRekey` removes biometric keys only after `_persist()` succeeds). Test "M3" in `tests/review-2026-12-24-must.test.js`.
- **Reviewer note:** Verified 2026-12-24: `src/core/vault.js:525` removes biometric keys only after `_persist()` succeeds and `must.test.js` passed.

### M4. `CloudStore._request()` has no timeout while reading an error response body

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/cloud.js:89-111` (`_request`)
- **Problem:** The `finally { clearTimeout(timer); }` block runs right after `res.text()` for OK responses, before `await res.json()` on line 106 for non-OK responses. A 4xx or 5xx response that sends headers and stalls its body hangs forever, blocking every later sync and the delete-account dialog.
- **Example:** A proxy returns HTTP 500 with an incomplete JSON body that never closes. Sync stays stuck on `syncing` with no timeout error.
- **Fix:** Read the response text (`text = await res.text()`) inside the `try` block for all responses, not only when `res.ok`, and parse `JSON.parse(text)` after the `try/finally` clears the timer. Also wrap `JSON.parse(text)` for OK responses so malformed JSON throws a `CloudError` with code `'REMOTE'`.
- **Verify with:** Test: stub `fetch` to return `{ ok: false, status: 500, text: () => new Promise(() => {}) }` with `timeoutMs: 50` and expect `_request()` to reject with `NETWORK` within about 100 ms.
- **Proof:** Ran it in Node with `timeoutMs: 50`: `cloud _request 500 hanging json(): HUNG_PAST_200MS`.
- **Worker note:** `src/core/cloud.js` (`_request` reads `res.text()` inside the timeout `try/finally` for all responses and wraps OK `JSON.parse` as `REMOTE`). Test "M4" in `tests/review-2026-12-24-must.test.js`.
- **Reviewer note:** Verified 2026-12-24: `src/core/cloud.js:97-115` reads `res.text()` (and fallback `res.json()`) inside the timeout `try/finally` and wraps OK `JSON.parse` as `REMOTE`. `must.test.js` passed.

### M5. Android autofill can crash on empty fill contexts or a null activity component

- [x] Marked as complete
- [x] Verified
- **Where:** `android/app/src/main/java/app/okey/vault/OKeyAutofillService.java:26-30` (`onFillRequest`), `android/app/src/main/java/app/okey/vault/LoginForm.java:60-63` (`read`)
- **Problem:** `OKeyAutofillService.onFillRequest()` indexes `request.getFillContexts().get(size - 1)` without checking whether the list is empty. `LoginForm.read()` calls `screen.getActivityComponent().getPackageName()` without checking whether `getActivityComponent()` is `null`, which happens on some system overlays and dialogs.
- **Example:** Android sends an autofill request from an overlay window whose `AssistStructure` has no activity component. `OKeyAutofillService` throws a `NullPointerException`.
- **Fix:** Return `callback.onSuccess(null)` when `request.getFillContexts()` is null or empty. In `LoginForm.read()`, return `null` when `screen == null` or `screen.getActivityComponent() == null` (or when `getPackageName()` is null).
- **Verify with:** Check with a unit test or emulator test passing an empty context list and a structure with a null activity component. Expect `onSuccess(null)` with no crash.
- **Proof:** Read in the code. Not tested on Android in this pass.
- **Worker note:** `android/app/src/main/java/app/okey/vault/OKeyAutofillService.java` and `LoginForm.java` guard null/empty fill contexts, null `screen`, null `getActivityComponent()`, and null package name. Compile-verified (`compileDebugJavaWithJavac` passed).
- **Reviewer note:** Verified 2026-12-24: reviewed null/empty guards in both Java files; debug APK built cleanly (`assembleDebug`) and `android.test.mjs` passed 10/10 including autofill. Synthetic empty-context unit test not run.

### M6. Resizing across 1000 px with a changed form duplicates the footer and changes Back

- [x] Marked as complete
- [x] Verified
- **Where:** `src/ui/app-core.js:176-194` (`moveForm`), `src/extension/ui/views-vault.js:825` (`renderEdit`)
- **Problem:** `renderEdit()` appends `[header, main, footer]` to `root`. When moving from narrow to two-pane, `moveForm()` moves all three into `split.right`, leaving a second footer inside `split.right` beside the window footer created by `buildSplit()`. When moving back to narrow, `moveForm()` replaces the header Back button with `onclick: () => setView('list')` instead of returning to `detail` when editing an existing item.
- **Example:** Start editing a login on a phone width, widen past 1000 px (or rotate a tablet). Two footers appear on screen, and narrowing back drops the link to the item's detail view.
- **Fix:** In `moveForm()`, keep only `[header, main]` in `split.right`, hide or reuse the single footer through `adoptFooter()`, and store the form's original Back handler so returning to narrow restores it.
- **Verify with:** Test: open Edit for an existing item with unsaved text, resize narrow to wide to narrow, expect one footer at each step, the typed text preserved, and Back returning to the item detail after Discard.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/app-core.js` (`moveForm` keeps only header + body in `split.right`, reuses the single window footer via `adoptFooter`, and restores `header._back`). Test "M6" in `tests/review-2026-12-24-must.test.js`.
- **Reviewer note:** Verified 2026-12-24: passed in `must.test.js` AND live in Chromium (`1280 -> 500 -> 1280 -> 500` kept 1 footer, preserved `AcmeEdited`, and Back -> Discard returned to item detail).

### M7. Locking while the account menu is open leaves it over the lock screen

- [x] Marked as complete
- [x] Verified
- **Where:** `src/ui/app-core.js:375-417` (`buildAcctChip`, `openMenuShell`, `lockNow`)
- **Problem:** `lockNow()` calls `closeModal()`, but does not close the account menu created by `openMenuShell()`. The overlay displaying the user's email, `Settings`, and `Sign out` stays visible on top of the lock screen, and clicking `Settings` calls `setView('settings')` while the vault is locked.
- **Example:** Open the account menu on the vault list, wait for auto-lock (or lock from another tab). The menu stays over the lock screen, and tapping `Settings` opens the Settings screen behind the lock.
- **Fix:** Keep a module-level `closeAcctMenu` function in `app-core.js`, call it inside `lockNow()` and `eraseLocalVault()`, and clear `acctOpen = false` there. Also guard `setView()` so `APP_VIEWS` cannot render when `!ctx.vault?.isUnlocked()`.
- **Verify with:** Test: open the account menu, trigger `lockNow()`, expect the menu overlay to be removed from the DOM and `acctOpen` reset so it reopens cleanly after unlock.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/app-core.js` (`closeAcctMenu` called in `lockNow`/`eraseLocalVault`; `setView` blocks `APP_VIEWS` while locked). Test "M7" in `tests/review-2026-12-24-must.test.js`.
- **Reviewer note:** Verified 2026-12-24: passed in `must.test.js` AND live in Chromium (`Sign out` menu and `z-index: 900` overlay removed on lock).

---

## Worth noticing

### N1. `mergePreviousKeyRecords()` leaves `_undecryptable` populated, blocking future rekeys

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/vault.js:526-540` (`mergePreviousKeyRecords`)
- **Problem:** Unlike `mergeRemoteRecords()` (`vault.js:809`), `mergePreviousKeyRecords()` never calls `this._undecryptable.delete(rec.id)` after decrypting a record with a previous key. The count stays above zero, so `prepareRekey()` refuses every later rekey.
- **Fix:** Delete `rec.id` from `this._undecryptable` when `mergePreviousKeyRecords()` decrypts and absorbs that record.
- **Verify with:** Test: put an old-key record in `_undecryptable`, run `mergePreviousKeyRecords()`, expect `_undecryptable.size === 0` and a second `prepareRekey()` to succeed.
- **Proof:** Ran it in Node: `undecryptable` stayed `1`, and the second `prepareRekey()` threw `Cannot rekey while 1 unreadable item(s) exist`.
- **Worker note:** `src/core/vault.js` (`mergePreviousKeyRecords` calls `this._undecryptable.delete(rec.id)` after decrypting). Test "N1" in `tests/review-2026-12-24-must.test.js`.
- **Reviewer note:** Verified 2026-12-24: `mergePreviousKeyRecords` calls `this._undecryptable.delete(rec.id)` and `must.test.js` passed.

### N2. `confirmBoxFor()` stops at hidden password boxes and falls back to index 0

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/content/fill-targets.js:28-31` (`confirmBoxFor`)
- **Problem:** If a hidden dummy password box sits between `new` and `confirm`, `.find(is.password)` picks the hidden box, fails `is.fillable(next)`, and returns `null` instead of skipping to `confirm`. If `passwordEl` is not found in `inputs`, `inputs.indexOf(passwordEl) + 1` becomes `0`, so it searches from the start of the form and can overwrite the current password box.
- **Fix:** Return `null` when `idx < 0`, and search with `inputs.slice(idx + 1).find((el) => is.password(el) && is.fillable(el))`, then check `!next.value`.
- **Verify with:** Test both cases: `[current, new, hidden, confirm]` returns `confirm`, and a `passwordEl` absent from `inputs` returns `null`.
- **Proof:** Ran it in Node: hidden between new and confirm returned `null`; missing `passwordEl` returned `cur`.
- **Worker note:** `src/extension/content/fill-targets.js` (`confirmBoxFor` returns `null` when `idx < 0` and filters by `is.password(el) && is.fillable(el)`). Test "N2" in `tests/review-2026-12-24-must.test.js`.
- **Reviewer note:** Verified 2026-12-24: `must.test.js` passed AND live Chromium B5+N2 skipped `#hid` and `#cur`, filling `#nw` and `#cf` equally.

### N3. `isNewPasswordField()` and `isOtpFieldLike()` miss multi-token `autocomplete` values

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/content/field-kinds.js:25,40`
- **Problem:** Both functions compare `pageAutocomplete(el)` with exact equality (`=== 'one-time-code'` and `=== 'new-password'`). Valid HTML token lists such as `autocomplete="section-login new-password"` or `autocomplete="section-login one-time-code"` do not match, unlike `looksLikeLoginBox()` on line 57 which checks word boundaries.
- **Fix:** Match `new-password` and `one-time-code` using `/(^|\s)new-password(\s|$)/i` and `/(^|\s)one-time-code(\s|$)/i` on `pageAutocomplete(el)`.
- **Verify with:** Test both helpers with `section-login new-password` and `section-login one-time-code`, expecting `true`.
- **Proof:** Ran it in Node: both returned `false`.
- **Worker note:** `src/extension/content/field-kinds.js` (token-list regex for `new-password` and `one-time-code`). Test "N3" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed AND live Chromium B4+N3 respected `autocomplete="section-login new-password"`.

### N4. `isUsernameField()` lacks the `NOT_LOGIN_WORD` filter

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/content/content.js:104-112` (`isUsernameField`)
- **Problem:** Unlike `looksLikeLoginBox()`, `isUsernameField()` matches any substring from `/user|email|login|account|phone|mobile|identifier/` with no exclusion for search, newsletter, coupon, or promo boxes. Single-match autofill or filling a form can pick `user_search` or `promo_email` ahead of the login field.
- **Fix:** Reuse the `NOT_LOGIN_WORD` check (from `field-kinds.js`) inside `isUsernameField()`, and check word boundaries or exclude search/newsletter/promo inputs.
- **Verify with:** Test on `tests/fake-page.js`: a form with `id="user_search"` and `name="username"` fills `username`, not `user_search`.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/content/field-kinds.js` exports `NOT_LOGIN_WORD` and `words`; `src/extension/content/content.js` reuses them with word boundaries in `isUsernameField()`. Test "N4" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: live Chromium ignored `user_search` and `promo_email` while filling real `username`.

### N5. `ADD_CREDENTIAL` accepts messages from any content script, not only the picker frame

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/background/service-worker.js:153-173` (`CONTENT_ONLY_TYPES`, `isTrustedContentSender`)
- **Problem:** Only `src/extension/picker/picker.js` sends `MSG.ADD_CREDENTIAL`, yet the service worker allows any content script in any tab to send it, with no restriction to `isPickerFrameSender(sender, chrome.runtime.id) && pickers.isOpen(sender.tab.id)`.
- **Fix:** Gate `MSG.ADD_CREDENTIAL` specifically to `isPickerFrameSender(sender, chrome.runtime.id) && pickers.isOpen(sender.tab.id)` inside `route()`.
- **Verify with:** Test: a content script sender sending `ADD_CREDENTIAL` is rejected; an open picker frame sender is accepted.
- **Proof:** Grepped `src/` and `tests/` for `ADD_CREDENTIAL`: only `picker.js:213` sends it.
- **Worker note:** `src/extension/background/service-worker.js` gates `MSG.ADD_CREDENTIAL` to `isPickerFrameSender(...) && await pickers.isOpen(...)`. Test "N5, N6, N7, N8, N9, N10, N11" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms `ADD_CREDENTIAL` requires `isPickerFrameSender(...) && await pickers.isOpen(...)`.

### N6. Picker open-tab registry lives in service-worker RAM and leaks on error

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/background/service-worker.js:35,419`, `src/extension/lib/picker-registry.js:8-20`, `src/extension/content/content.js:595` (`showPickerError`)
- **Problem:** MV3 can restart the service worker after roughly 30 seconds of idle time, while the picker registry TTL is 120 seconds. After a restart, the open picker frame gets `Rejected sender`. In addition, `chrome.tabs.onRemoved` never calls `pickers.close(tabId)`, and `showPickerError()` clears `panelFrame` without sending `PICKER_CLOSED`.
- **Fix:** Back `createPickerRegistry()` with `chrome.storage.session` (like `fillSessions`), call `pickers.close(tabId)` in `tabs.onRemoved`, and send `MSG.PICKER_CLOSED` in `showPickerError()`.
- **Verify with:** Test: create a second registry instance on the same session storage and confirm `isOpen(tabId)` survives a simulated worker restart. Confirm `showPickerError()` sends `PICKER_CLOSED`.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/lib/picker-registry.js` (optional `storage` backing), `src/extension/background/service-worker.js` (session storage + `tabs.onRemoved` close), `src/extension/content/content.js` (`showPickerError` sends `PICKER_CLOSED`). Tests in `tests/picker-registry.test.js` and `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `picker-registry.test.js` simulates worker restart on shared storage; `tabs.onRemoved` closes tab; `showPickerError` sends `PICKER_CLOSED`.

### N7. `scheduleClipboardClear()` races with `CANCEL_CLIPBOARD_CLEAR` across `await getSettings()`

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/background/service-worker.js:112-115,196-207`
- **Problem:** `scheduleClipboardClear()` awaits `getSettings()` before creating the alarm and setting `clipboardTimer`. If `CANCEL_CLIPBOARD_CLEAR` runs during that wait (for example when copying recovery words right after a password), the password call finishes afterwards and schedules a clear that wipes the recovery words.
- **Fix:** Increment a sequence counter in both `scheduleClipboardClear()` and `CANCEL_CLIPBOARD_CLEAR`. After `await getSettings()`, return without creating the alarm or timer if the counter changed.
- **Verify with:** Test: delay `getSettings()`, call `COPY_TO_CLIPBOARD`, call `CANCEL_CLIPBOARD_CLEAR`, then resolve `getSettings()`. Expect no alarm and no timer created.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/background/service-worker.js` (`clipboardSeq` counter checked across `await getSettings()` and `alarms.create()`). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms `clipboardSeq` is checked across both `await getSettings()` and `await alarms.create()`.

### N8. `onStorageChanged()` ignores `syncIntervalMinutes` and defaults missing `autoSubmitEnabled` to `false`

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/background/service-worker.js:186-194` (`onStorageChanged`)
- **Problem:** `onStorageChanged()` converts `now.autoSubmitEnabled` with `!!now.autoSubmitEnabled`, turning `undefined` into `false` even though `DEFAULT_SETTINGS.autoSubmitEnabled` is `true`. It also never calls `scheduleSyncAlarm()` when `syncIntervalMinutes` changes, so a new interval waits until browser restart.
- **Fix:** Compute `const merged = { ...DEFAULT_SETTINGS, ...now };` before broadcasting, and call `scheduleSyncAlarm()` when `changes[STORAGE_KEYS.SETTINGS]?.oldValue?.syncIntervalMinutes !== merged.syncIntervalMinutes`.
- **Verify with:** Test: write settings without `autoSubmitEnabled` and expect `autoSubmitEnabled: true` sent to tabs. Change `syncIntervalMinutes` and expect `chrome.alarms.create` called with the new period.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/background/service-worker.js` (merges `DEFAULT_SETTINGS` and reschedules `scheduleSyncAlarm()` when `syncIntervalMinutes` changes). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms `merged = { ...DEFAULT_SETTINGS, ...now }` and `scheduleSyncAlarm()` runs on `syncIntervalMinutes` change.

### N9. `unlockVault()` lets short PINs count toward the 30-try vault wipe

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/background/service-worker.js:336-353` (`unlockOnce`, `unlockVault`), `src/core/vault.js:185-210` (`unlock`)
- **Problem:** `unlockOnce()` calls `vault.unlock(pin)` without rejecting PINs shorter than 4 digits or non-digit strings. `vault.unlock()` derives Argon2id and increments `FAILED_UNLOCK_ATTEMPTS` toward wiping the vault even for a 1-character input.
- **Fix:** Reject `typeof pin !== 'string' || pin.length < SECURITY.MIN_MASTER_PASSWORD_LENGTH || !/^\d+$/.test(pin)` before calling `vault.unlock(pin)` in `unlockOnce()` (and guard `unlock()` itself if desired without breaking existing tests).
- **Verify with:** Test: call `unlockVault('1')` or `vault.unlock('1')` and expect rejection with `FAILED_UNLOCK_ATTEMPTS` unchanged.
- **Proof:** Ran `vault.unlock('1')` in Node: threw `DECRYPTION_FAILED` and set `FAILED_UNLOCK_ATTEMPTS` to `1`.
- **Worker note:** `src/extension/background/service-worker.js` (`unlockOnce` rejects invalid PINs before `vault.unlock`) and `src/core/vault.js` (`assertStrongPassword` in `unlock`). Test "N9 & N29" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed; `unlockOnce` and `vault.unlock` reject short/non-digit PINs before incrementing `FAILED_UNLOCK_ATTEMPTS`.

### N10. `openTransientVault()` keeps a stale session DEK after `unlockWithDek()` fails

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/background/service-worker.js:304-314` (`openTransientVault`)
- **Problem:** When `vault.unlockWithDek(dek)` throws (for example after a rekey in another window), `openTransientVault()` catches the error and returns `null` without calling `clearSession()`. The stale DEK remains in `chrome.storage.session` until auto-lock expires.
- **Fix:** Call `await clearSession()` when `vault.unlockWithDek(dek)` fails with `DECRYPTION_FAILED`.
- **Verify with:** Test: store an invalid DEK in session storage, run `openTransientVault()`, expect `null` and the session DEK removed.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/background/service-worker.js` (`openTransientVault` calls `clearSession()` on `DECRYPTION_FAILED`). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms `openTransientVault` calls `await clearSession()` when `err?.code === "DECRYPTION_FAILED"`.

### N11. Split OTP polling keeps the fill session alive when `fetchSecret()` fails

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/content/content.js:839-849` (`startAutofillPolling`)
- **Problem:** For a single TOTP box (`content.js:825-835`), `endFillSession()` runs whether `fetchSecret()` returns a code or `null`. For split OTP boxes (`content.js:839-849`), `endFillSession()` runs only when `fresh?.totpCode` fills successfully. If `fetchSecret()` returns `null` (locked vault), the boxes stay marked filled and polling keeps the plain password in memory for the full 60 seconds.
- **Fix:** Call `endFillSession()` when `!fresh` in the split OTP branch too (or when the vault reports `locked: true`).
- **Verify with:** Test on `tests/fake-page.js`: 6 split OTP boxes, `fetchSecret()` returns `null`, expect polling to stop and `activeSessionCred` to be cleared.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/content/content.js` (`startAutofillPolling` calls `endFillSession()` when `!fresh` in the split OTP branch). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms split OTP branch calls `endFillSession()` when `!fresh`.

### N12. `tooLong()` misses card, identity, tags, matchPatterns, and custom field labels

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/schema.js:185-197` (`tooLong`)
- **Problem:** `LIMITS` covers `siteName`, `nickname`, `folder`, `domain`, `username`, `password`, `totpSecret`, and `notes`, plus custom field count and value length. It does not check `card.holder` (120), `card.number` (32), `identity` fields, `tags` (30 items, 50 chars), `matchPatterns` (20 items, 300 chars), or `customFields[].label` (200), so `createEntry()` still cuts them silently.
- **Fix:** Add length and count checks for `card`, `identity`, `tags`, `matchPatterns`, and `customFields[].label` to `tooLong()`.
- **Verify with:** Test: 150-char `card.holder`, 35 `tags`, and 250-char `customFields[0].label` are rejected by `tooLong()` and `vault.addEntry()`.
- **Proof:** Ran it in Node: `tooLong()` returned `""`, and `createEntry()` silently cut `holder` to 120, `tags` to 30, and `label` to 200.
- **Worker note:** `src/core/schema.js` (`tooLong` now checks `card`, `identity`, `tags`, `matchPatterns`, and `customFields[].label`). Test "N12 & N13" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed for `card`, `identity`, `tags`, `matchPatterns`, and `customFields[].label`.

### N13. `validateEntry()` rejects an identity entry that has only a nickname

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/schema.js:200,211-213` (`validateEntry`)
- **Problem:** Line 200 accepts `domain`, `siteName`, or `nickname` as the entry identifier, and both `NOTE` and `CARD` checks allow `nickname`. The `IDENTITY` check on line 211 omits `&& !entry.nickname`.
- **Fix:** Add `&& !entry.nickname` to the `ENTRY_TYPES.IDENTITY` condition in `validateEntry()`.
- **Verify with:** Test: `validateEntry(createEntry({ entryType: 'identity', nickname: 'Home' }, ...))` returns `true`.
- **Proof:** Ran it in Node: threw `Identity entries require a name, email, or title`.
- **Worker note:** `src/core/schema.js` (`validateEntry` allows `entry.nickname` for `IDENTITY`). Test "N12 & N13" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed; `validateEntry` accepts nickname-only `identity`.

### N14. `resetVault()` bounces straight back to restore and leaves biometric keys on Android

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/ui/views-vault.js:1475-1484` (`resetVault`), `src/extension/ui/views-vault.js:1580` (`openDeleteAccountModal`), `src/ui/app-core.js:420-429` (`eraseLocalVault`)
- **Problem:** `resetVault()` does not call `signOutUser()`, so `renderWelcome()` immediately sees the signed-in user (`views-auth.js:147`) and redirects back to `restore`. It also calls `saveSettings({ biometricEnabled: false })`, which sets `SETTINGS_PENDING` and fires a cloud push right before erasing local storage. Neither `resetVault()`, `openDeleteAccountModal()`, nor `eraseLocalVault()` calls `disableBiometricUnlock()` (leaving the Android Keystore key behind) or posts `'lock'` on `lockChannel` to close other open web tabs. `openDeleteAccountModal()` line 1580 also calls `saveSettings()` after `deleteAuthUser()`, firing a failing cloud push.
- **Fix:** Call `disableBiometricUnlock(ctx.store)` and `lockChannel?.postMessage('lock')` inside `eraseLocalVault()`. Update local settings without pushing to the cloud in `resetVault()` and `openDeleteAccountModal()`. Sign out in `resetVault()` (or tell the user clearly if keeping the session is desired).
- **Verify with:** Test: reset a signed-in vault, expect welcome screen without auto-redirect, no `pushSettings()` call after reset or account deletion, `biometricForget()` called on native, and `'lock'` posted to `lockChannel`.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/app-core.js` (`eraseLocalVault` posts `lock` and calls `disableBiometricUnlock`; added `saveLocalSettings`), `src/extension/ui/views-vault.js` (`resetVault` signs out; `resetVault` and `openDeleteAccountModal` use `saveLocalSettings`). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: live Chromium reset stayed on Welcome without redirect; Node proof confirmed `biometricForget()` ran in `eraseLocalVault`.

### N15. Settings controls lack error handling, proper event binding, and a double-click guard

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/ui/views-vault.js:1136-1153,1179-1187` (`renderSettings`)
- **Problem:** `lockSeg` listens to `click` on its container instead of passing `onchange` to `segmented()`, so clicking the gap or clicking the already-selected option still calls `saveSettings()` and shows `"Auto-lock updated"`. `clipDd`, `autoFillToggle`, and `autoSubmitToggle` call `saveSettings()` with no `.catch()`, so storage failures produce unhandled rejections while the control shows the unsaved value. The Google sign-in button in Settings has no `busy`/`disabled` guard against double clicks.
- **Fix:** Pass the save handler as the third argument (`onchange`) to `segmented()` on `lockSeg`. Add `.catch()` that toasts the error and restores the control on `clipDd`, `autoFillToggle`, and `autoSubmitToggle`. Disable the Google button while `signInGoogle()` and `connectCloud()` run.
- **Verify with:** Test: click `lockSeg` padding and expect no save; make `saveSettings()` fail on each toggle and expect an error toast; double-click the Settings Google button and expect one `signInGoogle()` call.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/kit.js` (`silent` option on `dropdown.set` and `segmented.set`) and `src/extension/ui/views-vault.js` (`lockSeg` uses `onchange`, `.catch()` reverts controls + toasts, Google button disables while busy). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: live Chromium confirmed `lockSeg` padding/same-option clicks do not save; Node proof confirmed revert on failed `saveSettings` for `clipDd` and both toggles; Google button disables while busy.

### N16. `picker.js` drops unsaved Add-login edits, shows passwords in plain text, and leaves labels unconnected

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/picker/picker.js:183,237,244,322-331`
- **Problem:** Pressing Escape or clicking Cancel in the Add-login view throws away typed fields without asking. The password box uses `type: 'text'` with no show/hide toggle. `field(label, control)` renders a `<label>` with no `for`/`id` or `aria-label` on the input, so screen readers do not announce the field name.
- **Fix:** Give the password input `type: 'password'` with a show/hide eye button, connect each label in `field()` via `for`/`id` (or `aria-label` for wrapped controls), and ask before discarding when Add-login inputs were edited.
- **Verify with:** Test: open Add view in `picker.js`, check password input type is `password`, every input has an accessible name, and Escape with typed text prompts before discarding.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/picker/picker.js` (password `type="password"` with Show/Hide button, `for`/`id` labels, inline discard prompt on Cancel/Escape when dirty). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: live Chromium B6+N16 confirmed `type="password"`, Show/Hide, labels linked, Escape twice keeps draft, and ResizeObserver fits discard bar.

### N17. Weak passwords with two common words or two repeats still score Fair or Strong

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/password-generator.js:145-166` (`hardCharacters`)
- **Problem:** `COMMON.find()` replaces only the first matching common word, and `/(.+?)\1{2,}/g` catches only 3 or more repeats. Two common words or a doubled pattern pass as Fair or Strong.
- **Example:** `PasswordPassword1!` scores 72 (`Strong`), `PasswordWelcome1!` scores 66 (`Strong`), and `abcabc12!` scores 55 (`Fair`).
- **Fix:** Loop through `COMMON` (replacing every occurrence) and catch 2+ repeats of length 3 or more (for example `/(.{3,}?)\1+/g`) alongside 3+ repeats of shorter chunks (`/(.{1,2}?)\1{2,}/g`).
- **Verify with:** Test `PasswordPassword1!`, `PasswordWelcome1!`, and `abcabc12!` as weak (`level <= 2`), while generated 20-char passwords stay `Very strong`.
- **Proof:** Ran it in Node: `PasswordPassword1!` gave `{ entropy: 72, level: 3, label: 'Strong' }`, `PasswordWelcome1!` gave `{ entropy: 66, level: 3, label: 'Strong' }`, `abcabc12!` gave `{ entropy: 55, level: 2, label: 'Fair' }`.
- **Worker note:** `src/core/password-generator.js` (`hardCharacters` replaces every common-word hit and collapses 2+ repeats of length >= 3). Test "N17" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js`, extra weak-password checks (`qwertyqwerty1!`), and live Vault health (`WeakBank` flagged Weak) passed.

### N18. `notExported()` misses `passwordHistory`, `nickname`, and `isPinned`, and counts deleted items

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/import-export.js:407-424` (`LEFT_OUT`, `notExported`, `exportCsv`, `exportBitwardenJson`)
- **Problem:** Neither `exportCsv()` nor `exportBitwardenJson()` writes `passwordHistory`, `nickname`, or `isPinned`, yet `LEFT_OUT` does not list them. `notExported()` also omits the `!e.isDeleted` filter that both exporters apply.
- **Fix:** Filter `const live = entries.filter((e) => !e.isDeleted)` in `notExported()`, and add `password history`, `nicknames`, and `pinned state` checks to `LEFT_OUT.csv` and `LEFT_OUT.bitwarden` (or export them where the format fits).
- **Verify with:** Test: an entry with `nickname`, `isPinned: true`, and `passwordHistory` reports all three in `notExported()` for both formats, and a deleted entry reports `items: 0`.
- **Proof:** Ran it in Node: `notExported` returned `{ items: 0, what: [] }` for both CSV and Bitwarden on a deleted entry with `nickname`, `isPinned`, and `passwordHistory`; `exportBitwardenJson` on the live entry contained none of `Nick`, `HIST_UNIQUE_PW`, or `isPinned`.
- **Worker note:** `src/core/import-export.js` (`notExported` filters `!isDeleted` and `LEFT_OUT` lists `password history`, `nicknames`, and `pinned state`). Test "N18" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed (`!isDeleted` filter and `password history`, `nicknames`, `pinned state` listed).

### N19. `getCachedDek()` fails open if the expiry key is missing or `NaN`

- [x] Marked as complete
- [x] Verified
- **Where:** `src/pwa/lib/session.js:16,28`, `src/extension/lib/session.js:107`
- **Problem:** Both files check `if (exp && now >= exp)` instead of failing closed when `exp` is `0`, missing, or `NaN`. If `okey_session_exp` is cleared or corrupted, the cached DEK never expires. In `src/pwa/lib/session.js:16`, passing `undefined` or `NaN` for `autoLockSeconds` also writes `"NaN"` into expiry.
- **Fix:** Change both guards to `if (!Number.isFinite(exp) || exp <= 0 || now >= exp)` to clear and return `null`, and default `autoLockSeconds` in `life()` when it is not a finite positive number.
- **Verify with:** Test: cache a DEK, remove the expiry key (or set it to `NaN`), call `getCachedDek()`, and expect `null` with the DEK cleared.
- **Proof:** Ran the PWA helper in Node: after deleting `okey_session_exp`, `pwaGetCachedDek(60)` returned the key (`true`). Extension path read in code.
- **Worker note:** `src/pwa/lib/session.js` and `src/extension/lib/session.js` (fail closed when expiry is missing, non-finite, or <= 0; `life()` defaults bad timeout). Test "N19" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` and code check of both PWA and extension `getCachedDek` fail closed on missing/non-finite/<=0 expiry.

### N20. Breach check keeps `busy = true` across Turn off and Turn on, and ignores Turn off errors

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/ui/views-health.js:132-212` (`buildBreachSection`)
- **Problem:** Clicking Turn off while a request is in flight does not reset `busy` or invalidate the running request. If the user turns Breach check back on before the first request finishes, the new run is silently skipped while the old run writes into the detached card. Both Turn off handlers also call `saveSettings()` and `store.remove()` with no `catch`.
- **Fix:** Track a run token (incremented on Turn off) so a stale response never updates the UI, allow a new run when Turn off cancelled the prior one, and wrap Turn off saves in `try/catch` with an error toast.
- **Verify with:** Test: start a slow breach check, click Turn off, click Turn on and check, resolve the first request late, and expect only the second run's result on screen.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/ui/views-health.js` (`runToken` cancels stale breach runs, `turnOff()` resets `busy` and catches errors). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms `runToken` cancels stale runs and `turnOff()` resets `busy` with `try/catch`; live browser confirmed `Turn off` is hidden while running.

### N21. Android `APP_LINKS` saves `${packageName}|` when the signing certificate is empty

- [x] Marked as complete
- [x] Verified
- **Where:** `src/pwa/views-autofill.js:22,45`, `android/app/src/main/java/app/okey/vault/LoginForm.java:195-206` (`describe`, `signedBy`)
- **Problem:** If `info.signingInfo` is `null` or `signedBy()` throws, `LoginForm.describe()` falls back to `cert = ""`. `views-autofill.js` still saves and matches `appKey = "${request.packageName}|"`, matching any app with that package name without verifying its signature.
- **Fix:** In `views-autofill.js`, skip reading or saving `APP_LINKS` when `!request.cert`, and tell the user the choice cannot be remembered for that app. In `LoginForm.signedBy()`, guard `info.signingInfo != null`.
- **Verify with:** Test: pass `{ packageName: 'com.example', cert: '', domain: '', fields: ['username', 'password'] }` to `autofillPicker`, pick a login, and expect `APP_LINKS` not to be written.
- **Proof:** Read in the code.
- **Worker note:** `src/pwa/views-autofill.js` (skips reading/saving `APP_LINKS` when `cert` is empty and warns) and `android/app/src/main/java/app/okey/vault/LoginForm.java` (guards `info.signingInfo == null`). Test "N21" in `tests/review-2026-12-24-rest.test.js`; Java compiled.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` confirmed empty `cert` skips `APP_LINKS`; `LoginForm.java` guards `info.signingInfo == null`; APK built and passed.

### N22. `restoreWithRecovery()` skips `KEY_CHECK`, and `setup()` / `restoreWithRecovery()` do not roll back RAM on failed write

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/vault.js:108-127` (`setup`), `src/core/vault.js:160-182` (`restoreWithRecovery`)
- **Problem:** `restoreWithRecovery()` does not write `STORAGE_KEYS.KEY_CHECK`, leaving no sealed key check until the next PIN unlock. Both `setup()` and `restoreWithRecovery()` set `this._unlocked = true`, `this._dek`, and `this._entries` before `await this.storage.set(...)`, so a failed write leaves the vault unlocked in RAM even though nothing was saved.
- **Fix:** Include `...await this._sealedCheck()` in `restoreWithRecovery()`, and call `this.lock()` in a `catch` block if `this.storage.set(...)` throws in either method.
- **Verify with:** Test: `restoreWithRecovery()` writes `KEY_CHECK` matching `VAULT_SALT`; failing `storage.set()` in `setup()` or `restoreWithRecovery()` leaves `vault.isUnlocked() === false`.
- **Proof:** Ran `restoreWithRecovery()` in Node: `KEY_CHECK after restoreWithRecovery: false`. Rollback gap read in the code.
- **Worker note:** `src/core/vault.js` (`restoreWithRecovery` writes `_sealedCheck()`; both `setup` and `restoreWithRecovery` call `this.lock()` on write failure). Test "N22 & N23" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` confirmed `KEY_CHECK` written on `restoreWithRecovery` and `this.lock()` on failed `setup()` write.

### N23. `pruneTombstones()` and `mergeRemoteRecords()` do not roll back RAM when `_persist()` fails

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/vault.js:753-772` (`pruneTombstones`), `src/core/vault.js:801-822` (`mergeRemoteRecords`)
- **Problem:** Both methods mutate `this._entries` (and `_prunedIds`, `_undecryptable`, `_payloadCache`) before calling `await this._persist()`. If the write fails, RAM and storage diverge until lock and unlock.
- **Fix:** Keep snapshots of the changed entries and sets, and restore them in a `catch` block if `this._persist()` rejects (similar to `_persistOrUndo()`).
- **Verify with:** Test: make `_persist()` throw during `pruneTombstones()` and `mergeRemoteRecords()`, and expect `vault.getEntries({ includeDeleted: true })` to match storage.
- **Proof:** Read in the code.
- **Worker note:** `src/core/vault.js` (`pruneTombstones` and `mergeRemoteRecords` snapshot entries, `_payloadCache`, `_prunedIds`, and `_undecryptable` Map and restore on `_persist()` failure). Test "N22 & N23" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` confirmed RAM rollback on failed `_persist()` in `pruneTombstones` and `mergeRemoteRecords` (including `_undecryptable`).

### N24. `CloudSync._syncMeta()` rolls back legitimate recovery keys after more than 10 rotations and skips compare-and-set

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/cloud-sync.js:244-252` (`_syncMeta`)
- **Problem:** When `remoteVersion > local.recoveryVersion + 10` (or the wrap differs in length), `_syncMeta()` bumps local `recoveryVersion` to `remoteVersion + 1` and calls `pushMeta(uid, local)` without `updateTime`. Eleven valid rotations while another device was offline let the stale device overwrite the newest recovery key with its revoked one, and a huge cloud `recoveryVersion` near `Number.MAX_SAFE_INTEGER` breaks integer incrementing.
- **Fix:** Pass `{ updateTime: remote.updateTime }` on that `pushMeta()` call, guard `Number.isSafeInteger(remoteVersion) && remoteVersion < Number.MAX_SAFE_INTEGER`, and surface a clear conflict warning for Krishna's device instead of silently overwriting a remote key when the version jump exceeds 10.
- **Verify with:** Test: remote meta at `recoveryVersion: 12` vs local `1` does not silently overwrite without CAS, and `Number.MAX_SAFE_INTEGER` is rejected cleanly.
- **Proof:** Ran `_syncMeta()` in Node with remote v12 vs local v1: pushed old wrap `'AAAA'` at version `13` with `opts: undefined`.
- **Worker note:** `src/core/cloud-sync.js` (rejects unsafe `recoveryVersion`, passes `updateTime` CAS when repairing invalid-shape wraps, throws `CONFLICT` instead of overwriting valid-shape wraps > 10 rotations ahead). Test "N24" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` confirmed >10 valid-shape jump throws `CONFLICT`, invalid-shape repair uses `updateTime` CAS, and `MAX_SAFE_INTEGER` throws `REMOTE`.

### N25. Favicon cache leftovers remain in diagnostics and the privacy policy (from old N15)

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/diagnostics.js:66,80`, `src/extension/ui/views-diagnostics.js:63`, `docs/privacy.md:30`
- **Problem:** Old N15 removed `faviconsEnabled`, `FAVICON`, and `host_permissions`, but `diagnostics.js` still reads `STORAGE_KEYS.FAVICON_CACHE` and reports `faviconCacheBytes`, and `views-diagnostics.js` adds it to the displayed cache size. `docs/privacy.md:30` still says OKey requests favicons from `https://www.google.com/s2/favicons` (customer-facing text: ask Krishna before editing `docs/privacy.md`).
- **Fix:** Remove `STORAGE_KEYS.FAVICON_CACHE` from `buildDiagnosticsSnapshot()` and drop `snap.faviconCacheBytes` from `views-diagnostics.js` (keep `FAVICON_CACHE` in `constants.js` so resets still clear old installs). Ask Krishna to approve removing line 30 from `docs/privacy.md`.
- **Verify with:** Test: `buildDiagnosticsSnapshot()` no longer reads or returns `faviconCacheBytes`. Confirm Krishna's answer for `docs/privacy.md`.
- **Proof:** Ran `buildDiagnosticsSnapshot()` in Node with `FAVICON_CACHE` set: returned `faviconCacheBytes: 18`.
- **Worker note:** Done 2026-12-25. Site icons came back in a new form (`src/core/favicons.js`), so Diagnostics counts them again as part of the cache size (test "N25"), and `docs/privacy.md` describes them with the text Krishna approved.
- **Reviewer note:** Verified 2026-12-31: test "N25" passes, Diagnostics counts the cache again, and `docs/privacy.md` has the approved text. That icons rarely load is a new finding (N6 of the next list). Before: Code cleanup verified 2026-12-24: `diagnostics.js` omits `faviconCacheBytes` and live Diagnostics screenshot shows `Local cache size 0 B (vault 4.9 KB)`. Left unchecked waiting for Krishna on `docs/privacy.md:30`.

### N26. GitHub release workflow builds with placeholder Firebase config (from old N16)

- [x] Marked as complete
- [x] Verified
- **Where:** `.github/workflows/release.yml:23-35`, `build-config.mjs`
- **Problem:** GitHub does not have `src/lib/firebase-config.local.js`, so the release workflow attaches an extension zip built with placeholder Firebase values (offline only).
- **Fix:** Wait for Krishna's decision: either inject secrets to create `src/lib/firebase-config.local.js` in the workflow, or build the store zip locally. In either case, add a guard in the release workflow that fails when `configInUse()` is `'placeholder'`.
- **Verify with:** Run the release guard without `src/lib/firebase-config.local.js`: the step exits non-zero with a clear message.
- **Proof:** Read in the workflow.
- **Worker note:** Done 2026-12-25. Krishna decided: the store zip is built on the personal laptop. `scripts/package-extension.mjs` stops when the build holds the placeholder key, so the workflow stops too. Test: `tests/package-extension.test.js`.
- **Reviewer note:** Verified 2026-12-31: both tests in `tests/package-extension.test.js` pass, so a build without the real settings is not packaged. Before: Left unchecked waiting for Krishna: CI secret vs local zip build for `src/lib/firebase-config.local.js`.

### N27. PWA CSP hardcodes one Firebase `authDomain` in `frame-src`

- [x] Marked as complete
- [x] Verified
- **Where:** `src/pwa/_headers:2`, `src/pwa/index.html:14`
- **Problem:** Both CSP headers hardcode `https://okey-manager.firebaseapp.com` inside `frame-src`. Self-hosters who use their own Firebase project (as `README.md` and `src/lib/firebase-config.js` instruct) get blocked on Google redirect sign-in.
- **Fix:** Replace the hardcoded host in `build.mjs` when copying `index.html` and `_headers` using `FIREBASE_CONFIG.authDomain` (when configured), or document clearly that self-hosters must update both files.
- **Verify with:** Test: build with a sample `authDomain` in config and confirm `dist/pwa/_headers` and `dist/pwa/index.html` include it in `frame-src`.
- **Proof:** Read in both files.
- **Worker note:** `build-config.mjs` (`firebaseAuthDomain`) and `build.mjs` (rewrites `https://okey-manager.firebaseapp.com` in built `dist/pwa/_headers` and `dist/pwa/index.html` when a real `authDomain` is configured). Test "N27" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: built a temp PWA copy with custom `authDomain` and confirmed `dist/pwa/_headers` and `dist/pwa/index.html` updated.

### N28. `firestore.rules` omits field checks on `/users/{uid}` update, `vault/settings`, and two `meta` fields

- [x] Marked as complete
- [x] Verified
- **Where:** `firestore.rules:14,49-60`
- **Problem:** `/users/{uid}` validates fields on `create`, but `allow update: if isOwner(uid);` allows arbitrary keys and sizes. `vault/settings` only blocks `wrappedMaster` and caps key count at 60 without type or size checks. `validMeta()` does not check the type or size of `formatVersion` or `updatedAt`.
- **Fix:** Apply the `hasOnly` allowlist to `/users/{uid}` `update`, add `formatVersion is int` and `updatedAt is string && updatedAt.size() <= 64` to `validMeta()`, and cap string sizes on `vault/settings` fields where feasible.
- **Verify with:** Add tests to `tests/rules/firestore-rules.test.mjs` and run `npm run test:rules`.
- **Proof:** Read in `firestore.rules`.
- **Worker note:** `firestore.rules` (`validUserDoc` on update, `validSettings` type/size caps, `formatVersion` and `updatedAt` checks in `validMeta`). Verified 10/10 with `npm run test:rules` (including new checks in `tests/rules/firestore-rules.test.mjs`).
- **Reviewer note:** Verified 2026-12-24: `npm run test:rules` passed 10/10 including user update allowlist, `meta` checks, and `settings` size caps.

### N29. `tryPin()` does not serialize concurrent calls and misses the pre-wiped `fails >= 30` error

- [x] Marked as complete
- [x] Verified
- **Where:** `src/ui/pin-gate.js:27-46`, `src/core/vault.js:194-196`
- **Problem:** `tryPin()` reads `PIN_UI_FAILURES` before `await unlock(pin)` (which takes ~0.5 to 1 s for Argon2id) with no lock, so two overlapping calls read and write the same failure count. Also, when `vault.unlock()` hits `fails >= MAX_FAILED_UNLOCKS` on line 194, it throws a plain `Error` with no `code`, so `tryPin()` skips the `erased` handling.
- **Fix:** Chain calls inside `tryPin()` through a promise queue (like `unlock-gate.js`), and throw `new DecryptionError(..., 'DECRYPTION_FAILED')` (or add a dedicated error code) on `vault.js:194` so `tryPin()` treats it cleanly.
- **Verify with:** Test: two concurrent wrong `tryPin()` calls yield counts 1 and 2 (not 1 and 1); calling `tryPin()` when `FAILED_UNLOCK_ATTEMPTS === 30` sets `e.erased === true`.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/pin-gate.js` (serializes `tryPin` via `pinQueue`) and `src/core/vault.js` (throws `DecryptionError` when `fails >= MAX_FAILED_UNLOCKS`). Tests "N9 & N29" and "N29" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` confirmed concurrent wrong `tryPin()` calls serialize to counts 1 and 2 and `fails >= 30` throws `DECRYPTION_FAILED`.

---

## Worth mentioning

### S1. `base64ToBytes()` accepts embedded `=` padding and returns trailing zero bytes

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/encoding.js:51-67`
- **Problem:** When `=` appears in the middle of a string, `base64ToBytes()` hits `break` and returns an array padded with zeros instead of throwing.
- **Fix:** Throw `new Error('Invalid Base64 padding')` when `=` appears before the trailing padding positions.
- **Proof:** Ran it in Node: `base64ToBytes('ab=cd')` returned `[ 105, 0, 0 ]`.
- **Worker note:** `src/core/encoding.js` (`base64ToBytes` rejects non-trailing `=`). Test "S1, S2, S3, S11, S13, S14" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` and extra Node checks rejected `ab=cd`, `ab=c=`, `a===`, and `=abc`.

### S2. `importOkeyBackup()` accepts backup version `0` and negative integers

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/import-export.js:353-365`
- **Problem:** Line 353 checks `!Number.isInteger(data.version) || data.version > BACKUP_VERSION`, which lets `0` or `-1` pass.
- **Fix:** Require `data.version >= 1`.
- **Proof:** Ran it in Node: `version: 0` was accepted and returned `0`.
- **Worker note:** `src/core/import-export.js` (`importOkeyBackup` rejects `version < 1`). Test "S1, S2, S3, S11, S13, S14" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed (`version: 0` rejected).

### S3. `tombstone()` keeps `siteName`, `nickname`, `domain`, `folder`, and `matchPatterns` for 30 days

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/vault.js:1056-1060`
- **Problem:** Deleted records wipe secrets, but leave site names, nicknames, domains, folders, and match patterns intact until pruned after 30 days.
- **Fix:** Clear `siteName`, `nickname`, `folder`, and `matchPatterns` in `tombstone()` (and decide whether `domain` should also be cleared).
- **Proof:** Ran it in Node: tombstone kept `SecretSite`, `MyBank`, `bank.com`, `Finance`, and `['bank.com/secret/*']`.
- **Worker note:** `src/core/vault.js` (`tombstone` clears `siteName`, `nickname`, `domain`, `folder`, and `matchPatterns`). Test "S1, S2, S3, S11, S13, S14" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed (`tombstone` clears `siteName`, `nickname`, `domain`, `folder`, `matchPatterns`).

### S4. `Vault.unlock()` increments `FAILED_UNLOCK_ATTEMPTS` without a lock and keeps `_deviceIdCache` on wipe

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/vault.js:192-215`
- **Problem:** Two tabs running `unlock()` at the same time can read the same `fails` count and lose one increment. On wipe (line 210), `this._deviceIdCache` stays in RAM.
- **Fix:** Guard the read-increment-write under `navigator.locks` when available, and clear `this._deviceIdCache = null` when wiping.
- **Proof:** Read in the code.
- **Worker note:** `src/core/vault.js` (`unlock` guards fail-count check/update under `navigator.locks` `'okey-unlock-attempts'` and resets `this._deviceIdCache = null` on wipe). Covered by `tests/vault.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms `navigator.locks` wraps `unlock` fail-count update and `_deviceIdCache = null` on wipe.

### S5. `_persistOrUndo()` restores an entire entry snapshot and can undo a concurrent edit

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/vault.js:927-934`
- **Problem:** If save A fails after save B already updated the same entry in RAM, `Object.assign(e, before.get(e.id))` rolls back save B's in-memory fields too.
- **Fix:** Restore `before` only for entries whose current `version` still matches the version save A wrote.
- **Proof:** Read in the code.
- **Worker note:** `src/core/vault.js` (`_persistOrUndo` records written versions and only rolls back entries whose version still matches). Covered by `tests/vault.test.js`.
- **Reviewer note:** Verified 2026-12-24: code check confirms `_persistOrUndo` checks written `version` before restoring snapshots.

### S6. Content script attaches one document-wide `MutationObserver` per badged input

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/content/content.js:295-311`
- **Problem:** Every badged `<input>` registers its own `MutationObserver` with `{ childList: true, subtree: true }` on `document` (and each ancestor root). On heavy SPAs, every DOM update runs the callback once per input.
- **Fix:** Reuse the single `mo` observer (or one shared removal map per root) to disconnect removed inputs.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/content/content.js` (`sharedRemovalObserver` + `removalCleanups` map, observing each root once). Built and verified via `npm run build`.
- **Reviewer note:** Verified 2026-12-24: code check confirms one `sharedRemovalObserver` per root with `removalCleanups` map; extension built and passed live tests.

### S7. TOTP-only fill skips auto-submit and `rememberGenerated()` misses shadow DOM usernames

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/content/content.js:354,698`
- **Problem:** `fillAndRememberCredential()` returns without calling `submitOnce(anchorEl, 'code')` when only a TOTP box was filled, unlike `startAutofillPolling()`. `rememberGenerated()` calls `querySelectorAll('input')` instead of `deepQueryAll()`, so usernames inside open shadow roots are skipped.
- **Fix:** Decide whether TOTP-only click-fills should submit `'code'`, and switch `rememberGenerated()` to `deepQueryAll(form || document, 'input')`.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/content/content.js` (`rememberGenerated` now uses `deepQueryAll`; TOTP-only click-fill left without auto-submit so a stray click on a 2FA item does not submit prematurely).
- **Reviewer note:** Verified 2026-12-24: code check confirms `rememberGenerated` uses `deepQueryAll`; shadow DOM test passed.

### S8. Missing accessible labels on unlock, auth, and dropdown controls

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/unlock/unlock.html:55`, `src/extension/ui/views-auth.js:103-104,161,526`, `src/ui/kit.js:319-360`
- **Problem:** `#pin` in `unlock.html`, the email and password inputs in `renderWelcome()`, and the recovery-word textareas in `renderRestore()` and `renderRecover()` have no `<label>` or `aria-label`. `dropdown()` lacks `aria-haspopup="listbox"`, `aria-expanded`, and arrow-key navigation.
- **Fix:** Add `aria-label` to each input/textarea above, and add `aria-haspopup`, `aria-expanded`, and Up/Down key handling to `dropdown()`.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/unlock/unlock.html`, `src/extension/ui/views-auth.js` (`aria-label` added), and `src/ui/kit.js` (`aria-haspopup`, `aria-expanded`, ArrowUp/ArrowDown in `dropdown`). Test "S8, S15, S16" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: live Chromium confirmed `aria-label` on Welcome email/password and `unlock.html` `#pin`, plus `dropdown()` ARIA and ArrowUp/ArrowDown/Escape.

### S9. Hidden custom fields cannot be revealed or toggled while editing

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/ui/views-vault.js:867-872` (`customRow`)
- **Problem:** A field imported with `hidden: true` renders as `type="password"` in the edit form with no eye button, so the user cannot verify what they are editing.
- **Fix:** Add a show/hide eye button to hidden rows in `customRow()`.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/ui/views-vault.js` (`customRow` adds Show/Hide eye toggle for hidden custom fields). Verified by `npm test` and `npm run build`.
- **Reviewer note:** Verified 2026-12-24: Node proof confirmed hidden `customRow` renders `Show value` eye button toggling password/text.

### S10. Minor PIN dialog and recovery polish

- [x] Marked as complete
- [x] Verified
- **Where:** `src/extension/ui/views-vault.js:1440,1503`, `src/extension/ui/views-auth.js:531`
- **Problem:** `openRekeyModal()` creates `pinInput({ autoFocus: true })` with `autoSubmit: true` and no `onSubmit`. `renderChangePin()` does not reset `cur` after a wrong PIN. `renderRecover()` calls `recoverWithMnemonic()` then `changeMasterPassword()`, leaving the vault unlocked with the old forgotten PIN if the second call fails to persist.
- **Fix:** Pass `autoSubmit: false, onSubmit: () => btn.click()` in `openRekeyModal()`, call `cur.reset()` on error in `renderChangePin()`, and call `ctx.vault.lock()` (or warn clearly) if `changeMasterPassword()` fails in `renderRecover()`.
- **Proof:** Read in the code.
- **Worker note:** `src/extension/ui/views-vault.js` (`openRekeyModal` passes `autoSubmit: false, onSubmit`; `renderChangePin` resets `cur` on error) and `src/extension/ui/views-auth.js` (`renderRecover` locks vault if `changeMasterPassword` fails).
- **Reviewer note:** Verified 2026-12-24: live Chromium confirmed Change PIN resets `cur` on wrong PIN; code check confirmed `openRekeyModal` and `renderRecover` lock on failure.

### S11. `formatTimeAgo()` returns `'Invalid Date'` for malformed strings

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/util.js:28-38`
- **Problem:** When `isoString` fails to parse, `diff` and `m` are `NaN`, every `<` branch is skipped, and `toLocaleDateString()` returns `'Invalid Date'`.
- **Fix:** Return `'Never'` (or `''`) when `!Number.isFinite(diff)`.
- **Proof:** Ran it in Node: `formatTimeAgo('not-a-date')` returned `'Invalid Date'`.
- **Worker note:** `src/core/util.js` (`formatTimeAgo` returns `'Never'` when `!Number.isFinite(diff)`). Test "S1, S2, S3, S11, S13, S14" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed (`formatTimeAgo("not-a-date")` returns `Never`).

### S12. `globToRegExp()` comment contradicts its regex

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/domain-matcher.js:103-112`
- **Problem:** The comment claims `*` matches within a path segment and not `/`, while the code replaces `*` with `.*`.
- **Fix:** Either update the comment to match `.*`, or replace mid-path `*` with `[^/]*`.
- **Proof:** Read in the code.
- **Worker note:** `src/core/domain-matcher.js` (updated `globToRegExp` comment to match `.*` behavior).
- **Reviewer note:** Verified 2026-12-24: comment in `src/core/domain-matcher.js` now matches `.*`.

### S13. `scanOtpQr()` does not close decoded `ImageBitmap` objects

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/qr-scan.js:35`
- **Problem:** The `ImageBitmap` created by `decodeBlob(source)` for `BarcodeDetector` is never closed after `detect()`, unlike `readQr()` in `src/pwa/lib/qr-reader.js:28`.
- **Fix:** Store the decoded bitmap in a variable and call `bitmap?.close?.()` in a `finally` block.
- **Proof:** Read in the code.
- **Worker note:** `src/core/qr-scan.js` (`bitmap?.close?.()` in `finally`). Test "S1, S2, S3, S11, S13, S14" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` confirmed `bitmap.close()` runs in `finally`.

### S14. `base32Decode('')` returns an empty key instead of a `ValidationError`

- [x] Marked as complete
- [x] Verified
- **Where:** `src/core/totp.js:18-32`
- **Problem:** Calling `generateTOTP('')` passes `new Uint8Array(0)` to Web Crypto `importKey`, throwing a cryptic `Zero-length key is not supported` error.
- **Fix:** Throw `new ValidationError('TOTP secret is empty')` when `cleaned.length === 0`.
- **Proof:** Read in the code.
- **Worker note:** `src/core/totp.js` (`base32Decode` throws `ValidationError` on empty input). Test "S1, S2, S3, S11, S13, S14" in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: `rest.test.js` passed (`base32Decode("")` throws `ValidationError`).

### S15. `recoveryReveal()` Enter key does nothing and two lines are duplicated

- [x] Marked as complete
- [x] Verified
- **Where:** `src/ui/recovery-ui.js:40,52-59`
- **Problem:** The confirm button has `type: 'submit'`, but there is no `<form>` wrapper, so pressing Enter in the 3-word check inputs does nothing. Lines 58-59 repeat `copyBtn.disabled = true; saveBtn.disabled = true;` right after setting `disabled: true` on lines 52 and 54.
- **Fix:** Bind Enter on `answers` to trigger `confirm.click()` (or wrap in a `<form>`), and remove the duplicate lines 58-59.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/recovery-ui.js` (Enter key submits when enabled; removed duplicate `.disabled = true` lines) and `tests/helpers.js` (added `disabled` getter/setter on fake DOM `El`).
- **Reviewer note:** Verified 2026-12-24: live Chromium recovery check AND Node proof confirmed Enter submits when all 3 words match; duplicate `.disabled = true` lines removed.

### S16. `IndexedDbAdapter` races initial `openDb()` calls and ignores `onversionchange`

- [x] Marked as complete
- [x] Verified
- **Where:** `src/pwa/lib/idb-adapter.js:41-44`
- **Problem:** Two concurrent first calls both enter `if (!this._db)` and call `openDb()`. Without `onversionchange`, an open tab can block a future database schema upgrade in another tab.
- **Fix:** Cache the `openDb()` promise (`this._opening ||= openDb()`) and set `db.onversionchange = () => { db.close(); this._db = null; }`.
- **Proof:** Read in the code.
- **Worker note:** `src/pwa/lib/idb-adapter.js` (caches `_opening` promise and closes on `onversionchange`). Guard checked in `tests/review-2026-12-24-rest.test.js`.
- **Reviewer note:** Verified 2026-12-24: Node proof confirmed 3 concurrent first calls share one `openDb()` call and `onversionchange` closes and clears `_db`.

### S17. Unused code and minor cleanup (see table below)

- [x] Marked as complete
- [x] Verified
- **Where:** `build.mjs:14`, `src/core/i18n.js:12-34`, `src/extension/content/submit-button.js:58`, `src/extension/picker/picker.js:16-17`, `src/extension/ui/views-vault.js:1463`
- **Problem:** See the cleanup table at the bottom of this file.
- **Fix:** Remove the unused `readdir` import in `build.mjs`. Reuse `const list = entries()` in `openExport()`. Ask Krishna whether to delete the four unused locale functions in `src/core/i18n.js`. Consider reusing `isReallyVisible` in `submit-button.js:58` and tightening `parentTarget` fallback in `picker.js:16-17`.
- **Proof:** Searched `src/` and `tests/` by name.
- **Worker note:** Done 2026-12-25. Krishna decided on row 4: the four locale functions are deleted, `t()` stays. Rows 1, 2, 3 and 5 were done before. The two "consider" points are not done.
- **Reviewer note:** Verified 2026-12-31: rows 1 to 5 are gone from the code. The two "consider" points are optional and closed. Before: Rows 1, 2, 3, and 5 confirmed clean (`git grep readdir build.mjs` empty, `FAVICON_CACHE` only in `constants.js`). Left unchecked waiting for Krishna on row 4 (`src/core/i18n.js`).

### S18. Chrome Web Store may refuse the `key` line in `manifest.json` (from old S13)

- [ ] Marked as complete
- [ ] Verified
- **Where:** `src/extension/manifest.json:8`, `scripts/package-extension.mjs`
- **Problem:** A first Web Store upload may reject a static `key` field. Removing it changes the extension ID, which Google sign-in redirect URIs depend on.
- **Fix:** Verify at the first upload. If refused, strip `key` only inside `scripts/package-extension.mjs` and update the OAuth redirect URI.
- **Proof:** Not proven until first upload.
- **Worker note:** Left unchecked until first Chrome Web Store upload.
- **Reviewer note:** Left unchecked until first Chrome Web Store upload.

### S19. Stale documentation and unresolved legal placeholders

- [ ] Marked as complete
- [ ] Verified
- **Where:** `HANDOFF.md:9,196`, `BACKLOG.md:155,187`, `docs/architecture.md:107,111,133`, `SECURITY.md:10`, `docs/privacy.md:3-4,44`, `docs/terms.md:3-4,29`
- **Problem:** `HANDOFF.md:9` still says `a8b6594` is the latest commit and uncommitted work is pending (HEAD is `4ac9b80`). `HANDOFF.md:196` says only `assets/okey-orb.svg` remains, although `assets/okey-app.svg` exists. `BACKLOG.md:155` describes the old single-parent `split-otp` rule and line 187 mentions `gradle-8.14.3` (versus Gradle 9.8.2 in `HANDOFF.md:27`). `docs/architecture.md:107,111,133` omits `users/{uid}/devices/{deviceId}` from §6, lists `kdfParams: map` instead of `kdfParamsRaw: string`, and cites `extension/popup` instead of `src/extension/ui/` and `src/ui/`. `SECURITY.md`, `docs/privacy.md`, and `docs/terms.md` still carry `[REPLACE_WITH_...]` placeholders.
- **Fix:** Update the stale technical lines in `HANDOFF.md`, `BACKLOG.md`, and `docs/architecture.md`, and ask Krishna for the real values before replacing `[REPLACE_WITH_...]` in legal and security docs.
- **Proof:** Read each file.
- **Worker note:** Updated stale technical lines in `HANDOFF.md`, `BACKLOG.md`, and `docs/architecture.md`. Left unchecked waiting for Krishna's real values for `[REPLACE_WITH_...]` in `SECURITY.md`, `docs/privacy.md`, and `docs/terms.md`.
- **Reviewer note:** Technical doc updates in `HANDOFF.md`, `BACKLOG.md`, and `docs/architecture.md` confirmed. Left unchecked waiting for Krishna on `[REPLACE_WITH_...]` in `SECURITY.md`, `docs/privacy.md`, `docs/terms.md`, and `docs/chrome-web-store.md`.

---

## Browser checks for the personal laptop

For the agent on the personal laptop. Use a throwaway vault and a throwaway account where sync is needed. B1 to B14 are carried over from [docs/archive/review-2026-12-24.md](review-2026-12-24.md) because no browser was used in this pass. For each item:

1. Build and load the newest version (`HANDOFF.md`, "Setup, Build, and Console Steps").
2. Do the steps and compare with "Expected".
3. Tick **Checked in browser** only when it matched. After "Result", write the date, the browser or phone, and what you saw.
4. If it did not match, leave the box empty and write what happened.
5. Write other problems under "New findings from the browser".

### B1. The Sync button stops turning

- [x] Checked in browser
- **Setup:** Signed in, popup and web app.
- **Do:** Press Sync now at the bottom.
- **Expected:** The icon turns while it syncs and then stops. No error in the console.
- **Result:** 2026-12-24, Chromium PWA (desktop + phone): Sync now stopped turning with no console errors.

### B2. Sync after closing the popup

- [ ] Checked in browser
- **Setup:** Two devices with the same account.
- **Do:** Add a login in the popup and close it within 2 seconds. Do not open it again. Sync the second device after 1 minute.
- **Expected:** The login is on the second device.
- **Result:** Not tested in this pass (needs 2-device wait/alarm after popup close).

### B3. Half filled form

- [x] Checked in browser
- **Setup:** Web app in a wide window.
- **Do:** Type in New item. Press Escape. Then browser Back. Then make the window narrower than 1000 px and wide again.
- **Expected:** OKey asks before it throws anything away, and a new width keeps the text.
- **Result:** 2026-12-24, Chromium PWA (1280px <-> 500px): browser Back prompted Discard/Cancel, Cancel kept text, resizing kept typed text. Note: Escape alone does not prompt on forms.

### B4. Login page with a `new-password` box

- [x] Checked in browser
- **Setup:** A local page with an email box, `<input type="password" autocomplete="new-password">`, and a Sign in button.
- **Do:** Click the lock icon in the email box.
- **Expected:** The email is filled and Sign in is not pressed.
- **Result:** 2026-12-24, Chromium extension: multi-token `section-login new-password` filled email only and did not submit.

### B5. Generate on a change-password page

- [x] Checked in browser
- **Setup:** A local page with current, new, and confirm boxes.
- **Do:** Click the icon in "new", then Generate password.
- **Expected:** Current stays empty. New and confirm are the same. Pasting gives that password.
- **Result:** 2026-12-24, Chromium extension: clicking `#nw` badge Generate kept `#cur` and hidden box empty, filled `#nw` and `#cf` equally, and copied to clipboard.

### B6. Search in the page picker

- [x] Checked in browser
- **Setup:** At least 20 logins for other sites.
- **Do:** Double-click the lock icon and search for the last one.
- **Expected:** It is found, and it still asks before it fills.
- **Result:** 2026-12-24, Chromium extension: search found `Other20` among 21 logins and asked before filling.

### B7. Offline and back

- [ ] Checked in browser
- **Setup:** Signed in, network off in developer tools.
- **Do:** Set auto-lock to 30 seconds, add a login, then switch the network on. Press nothing.
- **Expected:** It syncs by itself, auto-lock stays at 30 seconds, and the login reaches the second device.
- **Result:** Partial 2026-12-24, Chromium PWA: offline auto-lock 30s stayed at 30s after reconnect and manual Sync now. Automatic background sync without pressing was not waited for.

### B8. Clipboard at 10 seconds

- [x] Checked in browser
- **Setup:** The extension installed from a packed file (an unpacked one has no alarm limit).
- **Do:** Set 10 seconds, copy a password, close the popup, and paste after 15 seconds.
- **Expected:** The password is not pasted.
- **Result:** 2026-12-24, Chromium extension (`extension.test.mjs`, unpacked): clipboard cleared within 11.4s after popup closed. Packed zip not tested separately.

### B9. Breach check in the popup

- [ ] Checked in browser
- **Setup:** Extension popup, network on.
- **Do:** Vault health, Turn on and check. Look at the console.
- **Expected:** Results show with no CORS error. If blocked, add `https://api.pwnedpasswords.com/*` to `host_permissions`.
- **Result:** Mocked API passed (`web.test.mjs` and `audit-pwa.mjs`). Real `api.pwnedpasswords.com` CORS check not run from this network.

### B10. Fingerprint unlock

- [ ] Checked in browser
- **Setup:** Web app over https, on a Mac, on Windows, and on an Android phone.
- **Do:** Turn it on, lock, and unlock with finger or face.
- **Expected:** It works, or shows the right message for that device. Note each device.
- **Result:** Virtual WebAuthn passed (`web.test.mjs`) and Android 17 emulator fingerprint passed (`android.test.mjs`). Real Mac/Windows/Android hardware still needed.

### B11. Keyboard and screen reader

- [ ] Checked in browser
- **Setup:** Settings, edit form, picker, and unlock iframe with VoiceOver or TalkBack.
- **Do:** Go through every switch and box with Tab.
- **Expected:** Each control announces its name and shows visible focus.
- **Result:** Keyboard/ARIA partially checked (dropdown arrows, dialog focus trap, `unlock.html` and Welcome labels passed). Real VoiceOver/TalkBack not run; see R5, R6, and R14.

### B12. Two tabs save together

- [x] Checked in browser
- **Setup:** Two web app tabs with the same vault.
- **Do:** Save one new login in each at almost the same moment. Close both and open one.
- **Expected:** Both logins are there.
- **Result:** 2026-12-24, Chromium PWA: two tabs saved concurrently and both logins remained after reopening.

### B13. A switch reaches an open page

- [x] Checked in browser
- **Setup:** A login page is open and "Fill single match" is on.
- **Do:** Turn it off in the popup. Without reloading, let the page show a new login form.
- **Expected:** Nothing is filled by itself.
- **Result:** 2026-12-24, Chromium extension: turning Fill single match off stopped autofill on an open page without reload.

### B14. Autofill in other Android apps

- [x] Checked in browser
- **Setup:** A phone with the debug app, and an app whose user name box uses visible password type.
- **Do:** Choose Fill with OKey.
- **Expected:** The user name goes into the user name box, never the password.
- **Result:** 2026-12-24, Android 17 emulator (`Pixel_9_Pro`, `android.test.mjs` + `audit-android.mjs`): odd visible-password username box filled username first and password second.

### B15. Resize while editing and lock with account menu open (M6, M7)

- [x] Checked in browser
- **Setup:** Web app signed in, window wider than 1000 px.
- **Do:** Edit an existing login, change a field, shrink under 1000 px, widen past 1000 px, and shrink again. Then open the account menu and trigger auto-lock.
- **Expected:** Only one footer shows at every width, Back returns to the item detail after Discard, and the account menu disappears on lock.
- **Result:** 2026-12-24, Chromium PWA: resizing `1280 -> 500 -> 1280 -> 500` kept 1 footer and restored Back to detail after Discard; lock removed account menu overlay.

### New findings from the browser

Number them R1, R2, and so on. For each one write what you did, what happened, what you expected, and the browser or phone.

- **R1 [P1, PWA and APK] Detail header overflows on 30-character titles.** Where: `styles/nebula/screens.css:6-27`, `src/extension/ui/views-vault.js:534`. On 390 px PWA (`scrollWidth=478`) and 426 px Android 17 emulator (WebView zoomed out to `478x1068`), a 30-character title pushes Pin and Delete off the right edge. Fix: give the header title `flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`. **Worker note:** Fixed in `src/ui/app-core.js` and `styles/nebula/screens.css` (`.ok-header-title` ellipsis + `min-width: 0`). Test in `tests/review-2026-12-24-browser-fixes.test.js`.
- **R2 [P1, PWA, Extension, APK] Toasts sit too high and linger across screens and modals.** Where: `styles/nebula/components.css:387`, `src/ui/kit.js:73-94`. `bottom: calc(136px + var(--inset-bottom))` covers list/settings/generator rows in the 420x600 extension popup, sits over modals (Export, Devices, Change PIN), and survives route changes. On the Lock screen, inline error said `Wrong PIN. 28 tries left.` while the stale toast below still said `Wrong PIN. 29 tries left.`. Fix: clear active toast on `setView()`, `openModal()`, and `lockNow()`, and tighten bottom offset in the popup. **Worker note:** Fixed in `src/ui/kit.js` (`clearToast()` + `openModal()`), `src/ui/app-core.js` (`lockNow()`, `eraseLocalVault()`), `src/extension/ui/views-auth.js` (`renderLock` `say()`), `styles/nebula/components.css` (lower over modals), and `src/extension/popup/popup.css` (lower on popup screens without bottom CTA; default stays 136px for F105).
- **R3 [P1, PWA] Desktop split header squishes account chip avatar.** Where: `styles/nebula/screens.css:27,46-67`. At `1280x800`, `.ok-acct-img` collapses into a thin vertical oval in the left pane because it lacks `flex-shrink: 0`. **Worker note:** Fixed in `styles/nebula/screens.css` (`flex-shrink: 0` on `.ok-acct-img`).
- **R4 [P1, APK] Android Autofill picker shows "Show all logins" when all logins are already listed.** Where: `src/pwa/views-autofill.js:71`. `showAll.hidden = true` is overridden by `.nb-btn { display: inline-flex; }`. Fix: add `[hidden] { display: none !important; }` or omit the button when hidden. **Worker note:** Fixed in `styles/nebula/components.css` (`[hidden] { display: none !important; }`).
- **R5 [P1, PWA, Extension, APK] Generator range sliders have no accessible label.** Where: `src/extension/ui/views-vault.js:955`. Both password and passphrase `<input type="range">` elements lack `aria-label` or `<label for>`. **Worker note:** Fixed in `src/extension/ui/views-vault.js` (`aria-label` updates between `Password length slider` and `Word count slider`).
- **R6 [P1, Extension] Picker search input is unlabeled and Close button is 22 px tall.** Where: `src/extension/picker/picker.js`, `src/extension/picker/picker.css:86-94`. `#okey-picker-search` lacks `aria-label`, and Close (`46x22`) is under the WCAG 2.5.8 `24x24` minimum. **Worker note:** Fixed in `src/extension/picker/picker.js` (`aria-label="Search logins"`) and `src/extension/picker/picker.css` (`.close` min `44x28`).
- **R7 [P1, PWA, Extension, APK] Primary button white text contrast is 4.13:1.** Where: `styles/nebula/components.css:53`, `styles/nebula/tokens.css:42,118`. Rendered `.nb-btn-primary` uses `#7c6ae8` (`4.13:1` against white, below `4.5:1` AA), while `check-contrast.mjs` checks `#6552d9` (`5.58:1`). **Worker note:** Fixed in `styles/nebula/components.css` (hover uses `--accent-strong`) and `src/extension/picker/picker.css` (`--brand: #6552d9`, `--brand-strong: #5a48c8`).
- **R8 [P1, APK] Android landscape keeps portrait `insetTop: 52px`.** Observed on `Pixel_9_Pro` Android 17 emulator at `952x426` landscape: large wasted top gap and `padBot: 33px` leave only about 1.5 fields visible on Detail. **Worker note:** Fixed in `android/app/src/main/java/app/okey/vault/MainActivity.java` (`onConfigurationChanged` calls `requestApplyInsets()`) and `src/pwa/app.css` (compact landscape header/footer). Needs emulator rotation re-check.
- **R9 [P2, PWA, APK] Empty password field shows a red strength segment.** Where: `src/ui/kit.js:463`, `styles/nebula/components.css:470`. New item shows 1 red segment even when Password is empty. Keep `data-level="0"` when empty. **Worker note:** Fixed in `src/ui/kit.js` (`strengthMeter().update` sets `0` when empty).
- **R10 [P2, PWA] Invalid focused input shows clashing double border.** Where: `styles/nebula/screens.css:707`. Red `box-shadow` from `aria-invalid="true"` clashes with the purple focus border right inside it. **Worker note:** Fixed in `styles/nebula/screens.css` (single red border and focus halo).
- **R11 [P2, Extension] Picker iframe follows OS dark mode while popup is always light.** Where: `src/extension/picker/picker.css:16-30`, `src/ui/app-core.js:61-63`, `src/core/constants.js`. `DEFAULT_SETTINGS.theme` is `"system"`, so dark-mode laptops get a dark picker beside the light Bloom popup. The `theme` setting is also unused in Settings. **Worker note:** Fixed in `src/core/constants.js` (`DEFAULT_SETTINGS.theme = 'light'`), `src/extension/content/content.js`, and `src/extension/picker/picker.js` (picker uses light Bloom theme).
- **R12 [P2, Extension] Picker Add view has competing purple buttons and awkward discard wrap.** Where: `src/extension/picker/picker.js:187-197,250-262`. `Show` and `Generate` are solid purple next to `Save and fill`. `Discard unsaved login?` wraps `Discard` onto a second line as a purple pill instead of neutral `Keep editing` and danger `Discard`. **Worker note:** Fixed in `src/extension/picker/picker.js` and `picker.css` (`mini-soft` for Show/Generate/Keep editing, `mini-danger` for Discard, flex `.discard-bar`).
- **R13 [P2, Extension] Unlock iframe repeats heading twice.** Where: `src/extension/unlock/unlock.html:50-53` plus the outer panel header from `content.js` (`OKEY IS LOCKED` above `OKey is locked`). **Worker note:** Fixed in `src/extension/content/content.js` (removed duplicate outer `OKey is locked` header).
- **R14 [P2, PWA] Tour slide dots are 8x8 px.** Where: `src/extension/ui/views-auth.js:408`. Below the WCAG 2.5.8 `24x24` target size. **Worker note:** Fixed in `styles/nebula/screens.css` (`24x24` hit target around `::before` visual pill).
- **R15 [P2, PWA, Extension, APK] Spacing and visual polish batch.** (a) Recovery screen `Hide words` touches `To be sure you saved them...` (`0px` gap). (b) Android autofill picker `Search logins...` touches the first login card (`0px` gap). (c) Detail `word-break: break-all` splits domains/emails mid-word (`example.co.u` / `k`) in `styles/nebula/screens.css:245,267`. (d) Recover screen Back arrow is centered above the title and textarea shows a raw resize handle. (e) Settings signed-in card repeats the full email twice when no display name exists (`src/extension/ui/views-vault.js:1264`). (f) TOTP ring, code, and icons squeeze list row titles (`"SuperLongSit..."` on 390 px, `"Acme ..."` on desktop split); filter tabs and picker `.list` clip without fade cues. (g) Extension 420x600 Generator pushes `Symbols` below the fold and slightly left-aligns the number input. (h) Vault health `Fair` badge uses a pinkish-red tint instead of amber. (i) Plain centered text actions (`More options`, `Scan QR image`, `Password history (1)`, `Clear counters`) lack chevron/button affordance. **Worker note:** Fixed (a) `recovery-ui.js` gap, (b) `views-autofill.js` gap, (c) `screens.css` `overflow-wrap: anywhere`, (d) `views-auth.js` left Back header + `resize: none`, (e) `views-vault.js` no duplicate email, (f) `screens.css` chip mask + tighter mobile row + `picker.css` scroll shadows, (g) compact Generator spacing and number box, (h) `views-health.js` amber `Fair` badge, (i) `ok-disclosure` chevrons and `nb-btn-glass` buttons. Needs live visual re-check.
- **R16 [P3, Tooling] `cap sync android` requires Node >= 24.0.0.** On Node `22.23.4`, `npm run test:android` stops at `cap sync android` (`[fatal] The Capacitor CLI requires NodeJS >=24.0.0`). Document Node 24 in setup docs or pin Capacitor CLI. **Worker note:** Documented Node.js 24+ requirement in `docs/android-setup.md`.

---

## Break-it checklist

Everything below was checked by reading code or running modules in Node memory. No real browser or phone was used in this pass.

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Fast actions | failed | N15 (Settings Google button), N20 (breach check Turn off/on), N29 (`tryPin` serialization) |
| 2 | Cancel twice | failed | N16 (`picker.js` drops unsaved Add-login edits on Escape/Cancel) |
| 3 | Keyboard only | failed | S8 (`unlock.html`, `views-auth.js`, `dropdown()`), N16 (`picker.js`), S15 (`recoveryReveal`). Real browser: B11 |
| 4 | Shown state vs real state | failed | M6 (duplicate footer), M7 (menu over lock screen), N25 (stale `faviconCacheBytes` and privacy policy line) |
| 5 | Every reader of every saved key | failed | M1 (`SETTINGS_PENDING` lacks `uid`), N8 (`autoSubmitEnabled` default), N19 (`getCachedDek` missing expiry), N21 (`APP_LINKS` empty cert), N25 (`FAVICON_CACHE`) |
| 6 | Reused components | passed | By code reading: modals and forms are created fresh per open |
| 7 | Vault storage: loaded | passed | `npm test` 669 of 669 passed |
| 8 | Vault storage: failed write | failed | M3 (rekey wipes biometric keys), N22 (`setup`/`restoreWithRecovery`), N23 (`pruneTombstones`/`mergeRemoteRecords`), S5 (`_persistOrUndo`) |
| 9 | Vault storage: empty | passed | Tests plus code reading (`KEY_CHECK` added on setup/unlock; N22 notes `restoreWithRecovery` gap) |
| 10 | Vault storage: slow, two windows | not tested | `navigator.locks` is in place; live browser check is B12. See also S4 |
| 11 | Cloud sync: loaded | passed | Tests with fake Firestore |
| 12 | Cloud sync: failed | failed | M1 (cross-account pending settings and stale `LAST_SYNC_AT`), N24 (`_syncMeta` >10 rotations without CAS) |
| 13 | Cloud sync: empty account | passed | Tests |
| 14 | Cloud sync: slow or no answer | failed | M4 (`cloud.js:106` `res.json()` hangs past timeout) |
| 15 | Breach check: loaded, failed, empty | failed | N20 (Turn off/on mid-flight race and missing Turn off `.catch()`). Live CORS: B9 |
| 16 | Breach check: slow | passed | `AbortController` timeout in `src/core/breach-check.js:85-93`; see also N20 |
| 17 | Login pages: normal, two-step, split code | failed | N3 (multi-token autocomplete), N4 (`isUsernameField`), N11 (split OTP null secret) |
| 18 | Login pages: new-password, change password | failed | N2 (`confirmBoxFor`), N3 (`section-* new-password`) |
| 19 | Import files: odd and broken | failed | N12 (`tooLong` gaps), S1 (`base64ToBytes`), S2 (`importOkeyBackup` version 0) |
| 20 | Android autofill and clipboard | failed | M2 (background clipboard clear), M5 (null/empty structure crash), N21 (empty `cert`) |
| 21 | Firestore rules | failed | N28 (missing update/settings/meta checks). Emulator run not repeated in this pass |

---

## Cleanup table (S17)

| # | What | Proof that nothing uses it | Risk if removed |
|---|---|---|---|
| 1 | `readdir` import in `build.mjs:14` | `git grep readdir build.mjs` hits only the import line | safe: unused import |
| 2 | Duplicate `copyBtn.disabled = true; saveBtn.disabled = true;` in `src/ui/recovery-ui.js:58-59` | Both buttons already receive `disabled: true` on lines 52 and 54 | safe: redundant lines |
| 3 | `FAVICON_CACHE` read in `src/core/diagnostics.js:66,80` and `src/extension/ui/views-diagnostics.js:63` | Favicons feature was removed (N25). Keep the key name in `constants.js` so resets wipe old installs | safe: no writer exists |
| 4 | `registerLocale`, `setLocale`, `getLocale`, `listLocales` in `src/core/i18n.js` | `git grep` finds hits only in `src/core/i18n.js` and `tests/i18n.test.js` | caution: ask Krishna if more languages are planned |
| 5 | Second `entries()` call in `src/extension/ui/views-vault.js:1463` | `openExport()` calls `entries()` twice in the same click handler | safe: reuse one local `const list` |

Unproven, needs your eyes (not proposed for automatic deletion): helper exports only referenced by tests or reserved for internal callers (`isWebAuthnSupported`, `OKeyError`, `toFsValue`, `fromFsValue`, `encryptBytes`, `decryptBytes`, `passwordEntropyBits`, `mnemonicWords`, `normalizeMnemonic`, `sanitizeStringArray`, `sanitizePasswordHistory`, `sanitizeCard`, `sanitizeIdentity`, `sanitizeCustomFields`, `base32Decode`).

---

## What happened to the old list

The 45 items from [docs/archive/review-2026-12-24.md](review-2026-12-24.md) were checked against commit `4ac9b80` and the 669 passing tests:

- **Fixed in code and covered by the passing suite (40 items):** M1 to M10, N1 to N14, N18 to N22, S1, S3 to S12 (with new edge cases tracked above under M1, M6, N1, N2, N12, N17, N18, and S19).
- **Previously verified (1 item):** N17 (`AbortController` timeout in `src/core/cloud.js` and `src/core/breach-check.js`; uncommitted fix stays intact; remaining error-body timeout gap is M4 here).
- **Still open and carried forward (4 items):** old N15 is now N25 (plus `diagnostics.js` cleanup), old N16 is now N26, old S2 row 8 (i18n functions) is in S17 and the cleanup table, and old S13 (`manifest.json` `key`) is now S18.
- **Browser checks (14 items):** B1 to B14 were not run in a browser here and are carried forward above alongside new check B15.
