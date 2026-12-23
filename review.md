# Code diagnosis of OKey

Date: 2026-12-24
Branch: `krishna/new-release`, last commit `a8b6594` plus the changes that are not committed yet
Scope: the whole code base (`src/`, `android/`, `firestore.rules`, build scripts, workflows, docs), not only the changes

**Verdict:** 10 must do, 22 worth noticing, 13 worth mentioning. Not ready to ship: fix the must do items first.

The list of 2026-12-21 is in [docs/archive/review-2026-12-21.md](docs/archive/review-2026-12-21.md).

## Progress

<!-- progress:start (the reviewer writes this part) -->
**Verified:** `....................` 0% (0 of 45)

| Group | Verified | | Verified | Marked as complete | Total |
|---|---|---:|---:|---:|---:|
| Must do | `....................` | 0% | 0 | 0 | 10 |
| Worth noticing | `....................` | 0% | 0 | 0 | 22 |
| Worth mentioning | `....................` | 0% | 0 | 0 | 13 |
| **All findings** | `....................` | 0% | 0 | 0 | 45 |

**Browser checks:** `....................` 0% (0 of 14)
<!-- progress:end -->

## Rules for this file

1. The worker takes the items from top to bottom: M first, then N, then S.
2. For each fix, write a test that fails before the fix and passes after it. The reviewer runs it.
3. When the fix is done, the worker ticks **Marked as complete** and writes one line after "Worker note": the files and the test.
4. Only the reviewer ticks **Verified**, after running the proof again. If something is wrong, the reviewer clears
   "Marked as complete" and writes the reason after "Reviewer note".
5. Do not renumber or rewrite items, and change only your own lines, because two sessions write in this file. If an item
   is wrong or needs a decision by Krishna, leave the box empty and say so in the worker note.
6. The browser checks (B) are done on the personal laptop. No browser was used for this diagnosis.
7. Git tracks this file. Write no account names, passwords or local paths in it.

## Checks that were run (2026-12-24)

| Check | Result |
|---|---|
| `npm test` | 617 of 617 passed |
| `npm run typecheck` | 0 errors |
| `npm run check:contrast` | 10 of 10 passed |
| `npm run build`, `npm run test:rules`, Android build | not run by the reviewer |
| Real browser or phone | not used, see the B items |

"Ran it" in a proof means the real code was run in memory or on the fake page of `tests/fake-page.js`.

---

## Must do

### M1. A setting changed offline goes back to the old value

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js:64-70` (`saveSettings`), `src/ui/app-core.js:228` (`pullSettings` in `runSync`)
- **Problem:** `saveSettings()` sends the new settings to the cloud and ignores a failure. The next sync then pulls the old cloud copy and writes it over the local change. Nothing tells the user.
- **Example:** Offline, set auto-lock from 15 minutes to 30 seconds. Go online and let one sync run. Auto-lock is 15 minutes again, so the vault stays open longer than the user asked for.
- **Fix:** Save a mark in storage when settings change, and remove it only after `pushSettings()` worked. While the mark is there, `runSync()` pushes first and pulls after. A pull that was already running must not overwrite a change made meanwhile.
- **Verify with:** Test: cloud holds 900, the push fails, the user sets 30, sync works again. Expect 30 on the device and in the cloud.
- **Proof:** Ran it with the real app core and the fake Firestore: 30 became 900 after one sync.
- **Worker note:** `src/ui/app-core.js` (`saveSettings`, `pushPendingSettings`, `syncSettings`), key `SETTINGS_PENDING`. Tests "M1" in `tests/sync-screen.test.js`.
- **Reviewer note:**

### M2. Three PIN dialogs can erase the vault without a warning

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:1197-1240` (New recovery key), `src/extension/ui/views-vault.js:1286-1333` (Change PIN), `src/extension/ui/views-vault.js:1437-1495` (Rekey), `src/core/vault.js:185-213`
- **Problem:** Each dialog checks the PIN with `probe.unlock()`, and every wrong try counts towards the 30 that erase the vault. The lock screen shows how many tries are left and makes the user wait. These dialogs show only "Wrong PIN" and never wait. Change PIN and New recovery key also send a PIN of 1 to 3 digits, which counts as a wrong try.
- **Example:** Someone who forgot the PIN keeps trying in Change PIN. Try 30 erases the vault on this device while the old screen is still open, and the message is still "Wrong PIN".
- **Fix:** Use one shared helper for the three dialogs. It refuses fewer than 4 digits before trying, uses `wrongPinMessage()` from `src/core/pin-messages.js`, and keeps the same waiting times as the lock screen. After an erase it says so and opens the welcome screen.
- **Verify with:** Test each dialog: 2 digits do not raise the counter, try 25 shows the number of tries left, and an erase leads to the welcome screen.
- **Proof:** Ran 30 wrong tries: storage was empty and `vault.js` gave the warning from try 25 on. That the dialogs hide this text was read in the code.
- **Worker note:** New `src/ui/pin-gate.js` (`tryPin`, `checkPin`, `showPinError`), used by the lock screen and the three dialogs. Tests in `tests/pin-dialogs.test.js`. The number of tries left now comes from the vault's own counter.
- **Reviewer note:**

### M3. A half filled form is thrown away without asking

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js:181-183` (Escape), `src/ui/app-core.js:105` (browser Back), `src/ui/app-core.js:129` (`relayout`), `src/extension/ui/views-vault.js:804` (Back arrow)
- **Problem:** Escape, Back and the Back arrow leave the add or edit screen at once. A window that crosses 1000 px, for example a tablet that is turned, draws the form again from the saved login. Everything typed is lost.
- **Example:** Generate a password in New item, paste it on a sign-up page, come back and press Escape. The only copy in OKey is gone.
- **Fix:** Let the edit screen say whether something was changed. One guard at the place where screens change asks "Discard changes?", and only Discard leaves. `relayout()` must move the form, or wait, but never rebuild a changed one. Locking still leaves without asking.
- **Verify with:** Tests: change a field, then Escape, browser Back and a width change. The text is still there. With no change there is no question.
- **Proof:** Read in the code.
- **Worker note:** `guardLeaving`, `leaveForm` and `moveForm` in `app-core.js`, used by the edit screen. Tests in `tests/unsaved-form.test.js`.
- **Reviewer note:**

### M4. A change saved in the popup is not synced when the popup closes soon

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js:245` (`scheduleSync`, 6 seconds), `src/extension/popup/popup.js:25`, `src/extension/background/service-worker.js:125`
- **Problem:** The popup waits 6 seconds before it syncs, and its timer dies with it. The worker knows a `TRIGGER_SYNC` message, but nothing in `src/` sends it. The change goes out at the next popup visit, or with the alarm that runs once in 24 hours and only while OKey is unlocked.
- **Example:** Add a login in the popup and click back on the page. On the phone the login is missing until the popup is opened again on the laptop.
- **Fix:** Tell the worker at the moment of the change, and let it sync shortly after, once the popup is closed. Do not rely on a message sent while the popup is closing. Add `TRIGGER_SYNC` to `EXTENSION_PAGE_ONLY_TYPES`, because now a content script may send it too.
- **Verify with:** Test: a change followed by a closed popup makes the worker sync once. The same message from a content script is refused.
- **Proof:** Searched `src/` for a sender: 0. The rest was read.
- **Worker note:** `scheduleSync` tells the worker through `onChange` (`popup.js`), the worker syncs with a 30 second alarm and tries again while the popup is open. Tests "M4" in `tests/diagnosis-fixes.test.js` and `tests/sync-screen.test.js`.
- **Reviewer note:**

### M5. OKey presses Sign in with an empty password

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/content/content.js:710-728` (`fillAndRememberCredential`), `src/extension/content/content.js:735-753` (`fillCredential`)
- **Problem:** Some login pages mark their password box with `autocomplete="new-password"`. OKey does not fill such a box, which is right, but `fillCredential()` still returns it as if it was filled. So OKey presses the button.
- **Example:** The email box is filled, the password box is empty, and Sign in is pressed. On a site that counts failed logins this can lock the account.
- **Fix:** Return only the boxes that were really filled, and do not submit the last step while a visible password box is empty.
- **Verify with:** Test with `tests/fake-page.js`: email plus a `new-password` box. The email is filled and the button gets 0 presses.
- **Proof:** Ran the real `content.js` on a fake page: 1 press, and the password was empty at that moment.
- **Worker note:** `content.js` (`fillCredential`, `passwordBoxWaiting`). Test "M5" in `tests/content-page.test.js`. Found on the way: a user name box known only by `autocomplete="username"` was never filled, fixed with a test in the same file.
- **Reviewer note:**

### M6. Generate overwrites the current password box

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/content/content.js:329-340` (`fillGenerated`)
- **Problem:** For the "confirm" box the code takes the first other password box in the form. On a change-password page that is the box for the current password.
- **Example:** Boxes: current, new, confirm. After Generate in "new", the current box holds the generated password and confirm is empty.
- **Fix:** Take the next empty password box after the clicked one, never one before it, and only if it is really visible. If there is none, fill only the clicked box.
- **Verify with:** Test with three boxes (current stays empty, new and confirm are equal) and with two boxes on a sign-up page.
- **Proof:** Ran the real `content.js`: current 20 characters, new 20, confirm 0.
- **Worker note:** `confirmBoxFor` in `fill-targets.js`, used by `fillGenerated`. Test "M6" in `tests/fill-targets.test.js`.
- **Reviewer note:**

### M7. Search in the page picker finds only 8 of the other logins

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/background/credentials.js:14,46`, `src/extension/picker/picker.js:108-114`
- **Problem:** The worker sends the picker only the first 8 logins that do not belong to the site. The search box searches in those 8.
- **Example:** With 30 saved logins, searching for `Site20` says "No matches" although it exists.
- **Fix:** Send all names when the picker frame asks. Keep the short list, or none, for the content script, because it does not need the names. The picker already shows only 3 before a search. `tests/credentials.test.js:32` expects 8 and has to change.
- **Verify with:** Test: 30 logins, the picker frame gets all of them, and a search for number 20 finds it.
- **Proof:** Ran it with 30 logins: 8 were sent and `Site20` was not among them.
- **Worker note:** `credentials.js` (`others`), `service-worker.js`. The page script now gets no other names at all. Test "M7" in `tests/diagnosis-fixes.test.js`, `tests/credentials.test.js` changed from 8 to all.
- **Reviewer note:**

### M8. Chrome import loses the notes

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/import-export.js:72-84` (`importChrome`)
- **Problem:** Chrome exports the columns `name,url,username,password,note`. The importer never reads `note`, and the user is not told.
- **Example:** A login with the note `backup codes 1234` arrives without it. The user then deletes the CSV and the note is gone.
- **Fix:** Add `r.note` (and `r.notes`) to the notes, together with the "Original URL" line when both exist.
- **Verify with:** Test: a row with a note, one with a note and a long URL, and an old file without the column.
- **Proof:** Ran it: `notes` was empty.
- **Worker note:** `importChrome`. Test "M8" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### M9. "Will retry" is not true: nothing syncs when the network is back

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js:307`, `src/extension/ui/views-vault.js:1154` (`statusPill`), `src/pwa/lib/pwa-ux.js:11`
- **Problem:** The footer says "Offline, will retry", Settings says "Offline, retrying" and the web app bar says "sync will resume online". No code starts a sync when the network returns or when the app is shown again.
- **Example:** Add a login in the train. The network returns while OKey stays open. The login is not uploaded, and changes from other devices do not arrive, until the user changes something or presses Sync.
- **Fix:** Call `trySync('change')` on the browser's `online` event, and `trySync()` when the app is shown again after some minutes. Both go through the existing one-at-a-time rule.
- **Verify with:** Test: a failed sync, then an `online` event, gives exactly one new sync. No sync while locked or signed out.
- **Proof:** Searched `src/`: the only `online` listener updates the bar.
- **Worker note:** `src/ui/app-core.js` (`online` event, and shown again after 5 minutes). Tests "M9" in `tests/sync-screen.test.js`.
- **Reviewer note:**

### M10. Long notes are cut and OKey says "Saved"

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/schema.js:46,86,162-169`, `src/core/vault.js:609,633,664`
- **Problem:** `createEntry()` cuts every text to its limit without a word: notes at 20,000 characters, custom field values at 10,000, and custom fields after the 50th. The clear "too big to sync" message in `vault.js` comes later and never sees the lost part.
- **Example:** Paste a 25,000 character note and save. It holds 20,000, and the message is "Saved". An import does the same.
- **Fix:** In `addEntry`, `addEntries` and `updateEntry`, compare the input with the limits first and refuse with the name of the field. An import reports the row as failed. Keep the cutting for records from the cloud.
- **Verify with:** Test: 20,001 characters are refused in add, update and import, and 20,000 are saved whole.
- **Proof:** Ran it: 25,000 went in and 20,000 came out.
- **Worker note:** `tooLong` in `schema.js`, `assertNothingCut` in `vault.js`. Test "M10" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

---

## Worth noticing

### N1. The footer says "Synced" after signing out

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js:408` (`onAuthChanged`), `src/ui/app-core.js:303` (`syncLabel`)
- **Problem:** Signing out does not reset `ctx.syncStatus`, so the last "Synced" stays while nothing is synced any more.
- **Fix:** Reset the status, error, note and time when the user changes, also when another account signs in.
- **Verify with:** Test: sync, sign out, the label is "Local only".
- **Proof:** Ran it: signed out, and the label still began with "Synced".
- **Worker note:** `onUserChanged` in `app-core.js`. Test "N1" in `tests/sync-screen.test.js`.
- **Reviewer note:**

### N2. A failed save stays in memory

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:609-706` (`addEntry`, `addEntries`, `updateEntry`, `deleteEntry`, `deleteEntries`)
- **Problem:** These change the list in memory first and write to storage after. When the write fails (disk full), the list keeps the change.
- **Example:** The first save says "QuotaExceeded". Trying again says "Name already exists", although nothing is saved.
- **Fix:** Put the old list back when `_persist()` fails, in one shared place.
- **Verify with:** Test: a failing write leaves the list as it was, and the second try works.
- **Proof:** Ran it: 2 logins in memory, 1 in storage.
- **Worker note:** `_persistOrUndo` in `vault.js`. Two tests "N2" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### N3. Favorite, pin and delete fail in silence

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:340,390,514,520,529`
- **Problem:** These calls have no error handling. If the save fails, nothing is shown and the user believes it worked.
- **Fix:** Show the error message for each. `touchEntry` may stay quiet, but needs a `.catch()`.
- **Verify with:** Test: a failing vault gives an error message for each button.
- **Proof:** Read in the code.
- **Worker note:** `orSayWhy` in `views-vault.js`. Test "N3" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### N4. An empty tab says "Your vault is empty"

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:354-358` (`emptyState`), `src/extension/ui/views-vault.js:33` (`currentTab`)
- **Problem:** Only Favorites and a search have their own text. A tab with no items says the vault is empty. The open tab is also remembered after its folder or its last note is gone, so the list looks empty and no tab is marked.
- **Example:** Press Auth with 50 logins and no 2FA. OKey says "Your vault is empty. Add your first login."
- **Fix:** Show the vault text only when there are no items at all. Go back to All when the open tab no longer exists.
- **Verify with:** Test both cases.
- **Proof:** Read in the code.
- **Worker note:** `emptyState` and `paintChips`. Test "N4" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### N5. Hidden custom fields are shown, and lose their mark

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:490,774,845`
- **Problem:** A field that was hidden in Bitwarden is stored with `hidden: true`, but the detail screen shows it in the open, and saving the edit form always writes `hidden: false`.
- **Example:** A security answer or a card PIN from an import is readable at once.
- **Fix:** Show hidden fields with `addSecretField()`, keep the mark in the edit row, and mask its box.
- **Verify with:** Test: import, open, edit, save. The mark is still there.
- **Proof:** Read in the code.
- **Worker note:** `secretField` and `customRow`. Test "N5" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### N6. A custom field without a label is dropped

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:773-775`
- **Problem:** A row with a value but no label is filtered out, and OKey says "Saved".
- **Fix:** Mark the empty label as wrong and do not save. Skip only rows where both boxes are empty.
- **Verify with:** Test both kinds of rows.
- **Proof:** Read in the code.
- **Worker note:** `customRows` in the submit of the edit form. Test "N6" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### N7. Exports leave data out without saying so

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/import-export.js:406-431,454-467`, `src/extension/ui/views-vault.js:1348` (`exportToast`)
- **Problem:** The CSV has no custom fields, folders or favorites. The Bitwarden file has no folders, tags or address patterns. `countNotExported()` counts only files, cards and identities, so the message says all is well.
- **Example:** Export to CSV, delete the vault, and the custom fields are gone.
- **Fix:** Write folders into the Bitwarden file, because that format has them. Count everything else that is left out, and name it in the message.
- **Verify with:** Test: a login with one custom field gives the warning for CSV.
- **Proof:** Ran it: count 0, and the field was not in the CSV.
- **Worker note:** `notExported` replaces `countNotExported`, folders are written and read back. Test "N7" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### N8. Bulk export says "Exported" too early

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:344-349`
- **Problem:** The message is shown before the file is saved. In the Android app the user can close "Save as" and still reads "Exported CSV". There is also no warning that the file is not encrypted, as the normal export has.
- **Fix:** Pass the message as the `done` argument of `downloadFile()`, like the other exports, and show the same warning first.
- **Verify with:** Test: a cancelled save shows no message and keeps the selection.
- **Proof:** Read in the code.
- **Worker note:** `selectBar`. Test "N8" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### N9. Changing the type of a login erases its password

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:757-777`, `src/core/vault.js:669`
- **Problem:** Saving a login as Note, Card or Identity writes an empty user name, password, 2FA secret and website. The old password does not go into the history either.
- **Example:** One wrong click on Note, then Save, and the login cannot be used any more.
- **Fix:** Ask before saving when a filled part would be erased, and name it. Do nothing extra for a new item.
- **Verify with:** Test: Cancel keeps the login as it was.
- **Proof:** Read in the code.
- **Worker note:** `filledParts` and a question before the save. Test "N9" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### N10. Weak passwords count as strong

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/password-generator.js:107-141`, used by `src/core/vault-health.js:52`
- **Problem:** Strength is only length times the kinds of characters. Common words, repeats and rows of keys are not seen, so Vault health does not list them.
- **Example:** `Password123!` is "Strong", and the letter `a` twenty times is "Very strong".
- **Fix:** Add a small check for repeats, rows such as `1234` or `qwerty`, and a short list of common words. No large library: `popup.js` was at about 863,200 of 921,600 bytes on 2026-12-24.
- **Verify with:** Test those examples as weak, and a generated password as still strong.
- **Proof:** Ran it with four weak passwords. All were Strong or better.
- **Worker note:** `hardCharacters` in `password-generator.js`, no library. Test "N10" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### N11. "Clipboard clears in 10 seconds" cannot hold after the popup closes

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/background/service-worker.js:215-220`, `src/extension/manifest.json:7`
- **Problem:** After the popup closes, a Chrome alarm clears the clipboard. For an installed extension the shortest alarm is 30 seconds, and 1 minute before Chrome 120, while the manifest allows Chrome 110. An unpacked extension has no such limit, so a test build hides it.
- **Fix:** Let the worker also use a normal timer for times under a minute, and keep the alarm as the backup.
- **Verify with:** Test the timer with a fake clock, then B8.
- **Proof:** Read in the code. The Chrome limit is from memory, not tested.
- **Worker note:** `scheduleClipboardClear` in `service-worker.js`: exact timer plus the alarm. Test "N11" in `tests/diagnosis-fixes.test.js` runs the real worker. In a real browser the timer and the alarm first stopped each other, fixed in `clipboard-clear.js` with a test in `tests/clipboard-clear.test.js`.
- **Reviewer note:**

### N12. A failed session key leaves the vault open behind the lock screen

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-auth.js:186,503,588`, `src/ui/session-neutral.js`
- **Problem:** After the right PIN, an error in `cacheDek()` shows a message but does not lock the vault, and no auto-lock runs. Restore and recover say "failed" although they worked. Finding 18 of the old list fixed only the fingerprint button.
- **Fix:** Make a failed `cacheDek()` harmless in `session-neutral.js`: the user only has to type the PIN again after a reload.
- **Verify with:** Test all four places with a `cacheDek` that throws.
- **Proof:** Read in the code.
- **Worker note:** `cacheDek` in `session-neutral.js` never throws. Test "N12" in `tests/diagnosis-fixes.test.js` covers the shared function that all four places call, not each place.
- **Reviewer note:**

### N13. Two windows that save together can lose a login

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:41,922-971`
- **Problem:** `_persist()` puts saves in a line, but each window and the worker have their own line. Between reading and writing the list, another window can write, and its new login is overwritten.
- **Example:** Two web app tabs save a login at the same moment. One of them is missing after both are closed.
- **Fix:** Hold a Web Lock (`navigator.locks`) around the read and write in `_persistNow()`, and keep the present line where it does not exist.
- **Verify with:** Test: two vault objects on one storage with a slow write both keep their login.
- **Proof:** Read in the code, not reproduced.
- **Worker note:** `_persistNow` holds a web lock around read and write. Test "N13" in `tests/diagnosis-fixes.test.js` lost a login before the fix.
- **Reviewer note:**

### N14. Switches in the popup do not reach open tabs

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js:64`, `src/extension/background/service-worker.js:192-212`, `src/extension/content/content.js:1006-1018`
- **Problem:** The worker can send new settings to all tabs, but only after an `UPDATE_SETTINGS` message, and nothing sends one.
- **Example:** Turn off "Fill single match". A page that is already open can still fill a login by itself until it is reloaded.
- **Fix:** Let the content script listen to `chrome.storage.onChanged` through the worker, or send the message from `saveSettings()` in the popup.
- **Verify with:** Test: changing the switch reaches an open page.
- **Proof:** Searched `src/` for a sender: 0.
- **Worker note:** The worker listens to `chrome.storage.onChanged` and sends only the two switches a page needs. Test "N14" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### N15. The site icon setting can be turned on from the cloud, and nothing uses it

- [ ] Marked as complete
- [ ] Verified
- **Where:** `src/core/constants.js:105-122`, `src/core/settings.js:20,75`, `src/extension/manifest.json:18-20`, `docs/privacy.md`
- **Problem:** `faviconsEnabled` is not on the list of settings that stay on the device, although its comment says "opt in per device". No code loads icons any more, but the extension still asks for access to a Google address.
- **Fix:** Remove the setting, `FAVICON`, the permission and the Google image address in the security headers. The paragraph in `docs/privacy.md` is legal text: ask Krishna before changing it.
- **Verify with:** Test: the setting from the cloud is ignored. The manifest has no `host_permissions` left, unless B9 needs one.
- **Proof:** Ran it: the cloud value `true` was accepted.
- **Worker note:** Code done: setting, `FAVICON`, `host_permissions` and the image address are gone, test "N15" in `tests/diagnosis-fixes.test.js`. Open for Krishna: the "Favicons" line in `docs/privacy.md` describes something OKey no longer does.
- **Reviewer note:**

### N16. The released zip has no cloud sync

- [ ] Marked as complete
- [ ] Verified
- **Where:** `.github/workflows/release.yml:23-29`, `build-config.mjs`
- **Problem:** GitHub does not have `firebase-config.local.js`, because git ignores it. So the release is built with the placeholder values, and the attached extension works only offline.
- **Fix:** Krishna decides: put the values in a GitHub secret and write the file before the build, or build the store zip by hand. In both cases the release must stop when the placeholder is used.
- **Verify with:** Run the build without the local file: the release step fails with a clear message.
- **Proof:** Read in the workflow.
- **Worker note:** Needs a decision by Krishna. Nothing changed.
- **Reviewer note:**

### N17. Network calls can wait for ever

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/cloud.js:85`, `src/core/breach-check.js:85`, `src/ui/app-core.js` (`trySync`), `src/extension/ui/views-vault.js` (`openDeleteAccountModal`)
- **Problem:** No call has a time limit. A call that never answers keeps the sync running, every later sync joins it, and the delete account dialog waits for it while it cannot be closed.
- **Fix:** Add `AbortSignal.timeout(30_000)` to both calls and treat it as a network error.
- **Verify with:** Test: a call that never answers ends as `NETWORK`, and the next sync runs.
- **Proof:** Read in the code.
- **Worker note:** 30 second limit in `cloud.js` (also while the answer is read) and `breach-check.js`. Test "N17" in `tests/diagnosis-fixes.test.js` covers the cloud call.
- **Reviewer note:**

### N18. Every refusal is called "too big to sync"

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/cloud.js:255-270`, `src/ui/app-core.js:226`
- **Problem:** When a group of 50 is refused, each login is sent alone. That is right for one bad login, but it also happens when the server is down or busy, which makes 50 calls out of one. All that fail are reported as too big.
- **Fix:** Send one by one only after 400 or 403. Stop the sync on 429 and 5xx. Say "could not be synced" unless the size is really the reason.
- **Verify with:** Test: a 503 gives one call and an error.
- **Proof:** Read in the code.
- **Worker note:** `cloud.js` narrows down only 400 and 403, the text is now "could not be synced". Tests "N18" in `tests/diagnosis-fixes.test.js` and `tests/sync-screen.test.js`.
- **Reviewer note:**

### N19. Screen readers do not hear what a switch is for

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/kit.js:409-419` (`switchRow`), `src/extension/ui/views-vault.js:851-882` (`floatInput`, `fieldWrap`, `labeledField`)
- **Problem:** The text of a switch is not connected to it, so it is read as "checkbox" only. The labels in the edit form are not connected to their boxes, and the password box has no name at all.
- **Fix:** Give each input an `aria-label`, or connect the label with `for` and `id`, in these four helpers.
- **Verify with:** Test: every input made by the helpers has a name. Then B11.
- **Proof:** Read in the code.
- **Worker note:** `switchRow`, `floatInput`, `fieldWrap`, `labeledField`, `customRow`. Test "N19" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### N20. Fingerprint setup may refuse good devices

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/biometric.js:141-146`
- **Problem:** The code wants the key right when the credential is made. Some devices only say "supported" then, and give the key at the first sign-in. They get "not supported", and an unused passkey stays behind.
- **Fix:** When the answer says `prf.enabled` but has no key, ask once with `credentials.get()` and use that key.
- **Verify with:** Test with a fake device of both kinds, then B10.
- **Proof:** Read in the code. Which devices do this was not tested.
- **Worker note:** `askForKey` in `biometric.js`. Test "N20" in `tests/diagnosis-fixes.test.js` with a fake device of each kind.
- **Reviewer note:**

### N21. Android autofill can put the password in a user name box

- [x] Marked as complete
- [ ] Verified
- **Where:** `android/app/src/main/java/app/okey/vault/LoginForm.java:134-148`
- **Problem:** `TYPE_TEXT_VARIATION_VISIBLE_PASSWORD` counts as a password box, and this check comes before the words such as "username". Apps use this type on user name boxes to switch off spelling help. This code is new and still being written.
- **Example:** The user name box shows the password in readable letters.
- **Fix:** Decide by hints and words first. Use this type as a password only when nothing says user name or email.
- **Verify with:** Check with a small test app that has such a box, then B14.
- **Proof:** Read in the code.
- **Worker note:** `judge` in `LoginForm.java`. Android also adds its own hint `passwordAuto` to such boxes, which is now ignored. Checked on an Android 16 emulator with a small test app: `tests/local/android.test.mjs`.
- **Reviewer note:**

### N22. "Last synced: never", and every error is "offline"

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js:36,232`, `src/extension/ui/views-vault.js:1062`, `src/extension/ui/views-vault.js:1154` (`statusPill`)
- **Problem:** The time of the last sync is only in memory, so it is "never" after each start. Settings shows "Offline, retrying" for every error, also for "different vault" or a refusal.
- **Fix:** Save the time in the unused key `LAST_SYNC_AT`, and use the text of `syncLabel()` in Settings too.
- **Verify with:** Test: a new start shows the saved time, and `VAULT_EXISTS` shows its own text.
- **Proof:** Read in the code.
- **Worker note:** `LAST_SYNC_AT` is saved per account, Settings uses `syncLabel()`. Tests "N22" in `tests/sync-screen.test.js`.
- **Reviewer note:**

---

## Worth mentioning

### S1. An old key opens an empty vault after a rekey

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:228-235`
- **Problem:** The check for an old key only works when there is at least one login. With none, the old key is accepted, and the next login is saved under it. Rare: a second tab must reload within 2 minutes after a rekey of an empty vault.
- **Fix:** Store a small sealed test value with the vault and check it in `unlockWithDek()`.
- **Proof:** Ran it: after the PIN unlock there were 0 logins and 1 unreadable item.
- **Worker note:** `KEY_CHECK` in `vault.js`: a small sealed text, checked in `unlockWithDek()`. Two tests "S1" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### S2. Code that nothing uses

- [ ] Marked as complete
- [ ] Verified
- **Where:** `src/core/constants.js:71-74,115-121,153-160`, `src/core/vault.js:377,721,740,759`, `src/extension/lib/messages.js`
- **Problem:** See the cleanup table below.
- **Fix:** Remove what the table lists. Ask Krishna about the language functions.
- **Proof:** Searched `src/` and `tests/` by name.
- **Worker note:** Rows 1 to 6 of the cleanup table are removed (row 4 with its tests, row 5 because nothing sends them), row 7 is kept. Row 8, the language functions, needs a decision by Krishna.
- **Reviewer note:**

### S3. The reveal code exists three times

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:403-416,431-445,492-505`
- **Problem:** The password and the history repeat `addSecretField()`, and only the helper updates the name for screen readers.
- **Fix:** Use the helper in all three places.
- **Proof:** Read in the code.
- **Worker note:** `secretField` is the only one left. Test "S3" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### S4. Diagnostics always shows 0 failed unlocks

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/diagnostics.js:77`, `src/core/vault.js:216`
- **Problem:** Unlocking resets the counter, and the screen can only be opened after unlocking.
- **Fix:** Remove the row, or save the last count before the reset.
- **Proof:** Read in the code.
- **Worker note:** The row is removed. `tests/diagnostics.test.js` changed.
- **Reviewer note:**

### S5. "New here?" does not change

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-auth.js:127-131`
- **Problem:** After pressing "Create account" the line reads "New here? Sign in".
- **Fix:** Change both texts together, as `openEmailConnect()` does.
- **Proof:** Read in the code.
- **Worker note:** `views-auth.js`. Test "S5" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### S6. "Check again" does not check again

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-health.js:159`, `src/core/breach-check.js:79-80`
- **Problem:** Results are kept for 7 days, so the button shows the old answer.
- **Fix:** Let this button skip the saved results, or show their date.
- **Proof:** Read in the code.
- **Worker note:** `again` in `breach-check.js` and `views-health.js`. Test "S6" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### S7. The release trusts movable versions

- [x] Marked as complete
- [ ] Verified
- **Where:** `.github/workflows/release.yml:37,58`
- **Problem:** Two actions from other people run with write access under a version name that can be moved. The release also skips the type check and the rules test.
- **Fix:** Use the full commit id for both, and add `npm run typecheck`.
- **Proof:** Read in the workflow.
- **Worker note:** Both actions use the commit id that v3 and v2 pointed to on 2026-12-24, and the release runs the type check and the rules test. Not run on GitHub.
- **Reviewer note:**

### S8. Card secrets are readable while editing

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:582-587`
- **Problem:** Card number, CVV and PIN are plain text boxes. Month 99 is accepted, and a longer CVV is cut without a word.
- **Fix:** Mask CVV and PIN with an eye button, and check month 1 to 12 and the lengths.
- **Proof:** Read in the code.
- **Worker note:** `secretInput` and the checks in the submit. Test "S8" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### S9. Documents with old facts

- [x] Marked as complete
- [ ] Verified
- **Where:** `docs/architecture.md:171,182`, `HANDOFF.md`, `BACKLOG.md`
- **Problem:** There are two sections 12, and the paragraph about the Android session key stands under Clipboard. Both lists still link to numbers 7 and 17 of the old review.
- **Fix:** Number the sections again, move the paragraph to section 11, and link to B9 here and to `docs/archive/review-2026-12-21.md`.
- **Proof:** Read.
- **Worker note:** Sections renumbered, the paragraph moved, links go to B9 and the archive.
- **Reviewer note:**

### S10. The Android app is called "Web App" in Devices

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/lib/cloud-sync-factory.js:51`
- **Problem:** Phone and browser cannot be told apart in the list.
- **Fix:** Use `isNativeApp()` from `src/core/native.js`.
- **Proof:** Read in the code.
- **Worker note:** `cloud-sync-factory.js`. Test "S10" in `tests/diagnosis-fixes.test.js`.
- **Reviewer note:**

### S11. Locking one tab leaves the other tabs open

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/app-core.js` (`lockNow`)
- **Problem:** Each web app tab has its own open vault. The others stay open until their own auto-lock.
- **Fix:** Tell the other tabs with a `BroadcastChannel`.
- **Proof:** Read in the code.
- **Worker note:** `lockChannel` in `app-core.js`. Test "S11" in `tests/diagnosis-ui.test.js`.
- **Reviewer note:**

### S12. Leftovers in the code

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:249-254`, `src/core/schema.js:51-60`, `src/core/cloud.js:217-228`, `src/extension/background/service-worker.js:366-368`
- **Problem:** The comment for `_resealLegacy` stands above `_deviceId`, and the one for `createEntry` above a constant. `pushEntries` has two comments, and one `if (cleared)` is empty.
- **Fix:** Move the comments and remove the empty `if`.
- **Proof:** Read in the code.
- **Worker note:** Comments moved in `vault.js`, `schema.js` and `cloud.js`, the empty `if` is gone. No test, no behaviour changed.
- **Reviewer note:**

### S13. The Web Store may refuse the `key` line

- [ ] Marked as complete
- [ ] Verified
- **Where:** `src/extension/manifest.json:8`, `scripts/package-extension.mjs`
- **Problem:** I remember that a new upload may not have `key` in the manifest. Without it the store gives another extension id, and Google sign-in depends on the id.
- **Fix:** Check at the first upload. If it is refused, remove `key` in the packaging script only, and update the sign-in address.
- **Proof:** Not proven.
- **Worker note:** Cannot be checked before the first upload. Nothing changed.
- **Reviewer note:**

---

## Browser checks for the personal laptop

For the agent on the personal laptop. Use a throwaway vault, and a throwaway account where sync is needed. Do an item
after its finding is marked as complete, except B9, which needs no fix first. For each item:

1. Build and load the newest version (`HANDOFF.md`, "Setup, Build, and Console Steps").
2. Do the steps and compare with "Expected".
3. Tick **Checked in browser** only when it matched. After "Result", write the date, the browser or phone, and what you saw.
4. If it did not match, leave the box empty and write what happened. The finding then goes back to the worker.
5. Write other problems you see under "New findings from the browser".

### B1. The Sync button stops turning (fixed on 2026-12-24)

- [ ] Checked in browser
- **Setup:** Signed in, popup and web app.
- **Do:** Press Sync now at the bottom.
- **Expected:** The icon turns while it syncs and then stops. No error in the console.
- **Result:**

### B2. Sync after closing the popup (M4)

- [ ] Checked in browser
- **Setup:** Two devices with the same account.
- **Do:** Add a login in the popup and close it within 2 seconds. Do not open it again. Sync the second device after 1 minute.
- **Expected:** The login is on the second device.
- **Result:**

### B3. Half filled form (M3)

- [ ] Checked in browser
- **Setup:** Web app in a wide window.
- **Do:** Type in New item. Press Escape. Then browser Back. Then make the window narrower than 1000 px and wide again.
- **Expected:** OKey asks before it throws anything away, and a new width keeps the text.
- **Result:**

### B4. Login page with a new-password box (M5)

- [ ] Checked in browser
- **Setup:** A local page with an email box, `<input type="password" autocomplete="new-password">` and a Sign in button.
- **Do:** Click the lock icon in the email box.
- **Expected:** The email is filled and Sign in is not pressed.
- **Result:**

### B5. Generate on a change-password page (M6)

- [ ] Checked in browser
- **Setup:** A local page with current, new and confirm boxes.
- **Do:** Click the icon in "new", then Generate password.
- **Expected:** Current stays empty. New and confirm are the same. Pasting gives that password.
- **Result:**

### B6. Search in the page picker (M7)

- [ ] Checked in browser
- **Setup:** At least 20 logins for other sites.
- **Do:** Double click the lock icon and search for the last one.
- **Expected:** It is found, and it still asks before it fills.
- **Result:**

### B7. Offline and back (M1, M9)

- [ ] Checked in browser
- **Setup:** Signed in, network off in the developer tools.
- **Do:** Set auto-lock to 30 seconds, add a login, then switch the network on. Press nothing.
- **Expected:** It syncs by itself, auto-lock stays at 30 seconds, and the login reaches the second device.
- **Result:**

### B8. Clipboard at 10 seconds (N11)

- [ ] Checked in browser
- **Setup:** The extension installed from a packed file. An unpacked one has no alarm limit and proves nothing.
- **Do:** Set 10 seconds, copy a password, close the popup, and paste after 15 seconds.
- **Expected:** The password is not pasted.
- **Result:**

### B9. Breach check in the popup (17 in the old list)

- [ ] Checked in browser
- **Setup:** Extension popup, network on.
- **Do:** Vault health, Turn on and check. Look at the console.
- **Expected:** Results show and there is no CORS error. If there is one, add `https://api.pwnedpasswords.com/*` to `host_permissions`.
- **Result:**

### B10. Fingerprint unlock (N20)

- [ ] Checked in browser
- **Setup:** Web app over https, on a Mac, on Windows and on an Android phone.
- **Do:** Turn it on, lock, and unlock with the finger or face.
- **Expected:** It works, or the message is right for that device. Write down each device.
- **Result:**

### B11. Keyboard and screen reader (N19)

- [ ] Checked in browser
- **Setup:** Settings and the edit form, with VoiceOver or TalkBack.
- **Do:** Go through every switch and box with Tab.
- **Expected:** Each one is read with its name, and the focus can be seen.
- **Result:**

### B12. Two tabs save together (N13)

- [ ] Checked in browser
- **Setup:** Two web app tabs with the same vault.
- **Do:** Save one new login in each at almost the same moment. Close both and open one.
- **Expected:** Both logins are there.
- **Result:**

### B13. A switch reaches an open page (N14)

- [ ] Checked in browser
- **Setup:** A login page is open and "Fill single match" is on.
- **Do:** Turn it off in the popup. Without a reload, let the page show a new login form.
- **Expected:** Nothing is filled by itself.
- **Result:**

### B14. Autofill in other Android apps (N21)

- [ ] Checked in browser
- **Setup:** A phone with the debug app, and an app whose user name box has the type visible password.
- **Do:** Choose Fill with OKey.
- **Expected:** The user name goes into the user name box, never the password.
- **Result:**

### New findings from the browser

Number them R1, R2 and so on. For each one write what you did, what happened, what you expected, and the browser or phone.

---

## Break-it checklist

Everything here was checked by reading code or in memory. A row that needs a screen is "not tested".

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Fast actions | passed | By code reading: unlock, import, rekey, delete account and the badge take one action at a time |
| 2 | Cancel twice | failed | M3: one Escape is enough to lose a form |
| 3 | Keyboard only | not tested | B11. By code reading, focus stays in dialogs and goes back to the opener |
| 4 | Shown state vs real state | failed | M9, N1, N4, N8, N22, S4 |
| 5 | Every reader of every saved key | failed | M1 (settings), N15 (`faviconsEnabled`), S2 (keys that nothing reads) |
| 6 | Reused components | passed | By code reading: dialogs and forms are built new each time |
| 7 | Vault storage: loaded | passed | Tests |
| 8 | Vault storage: failed write | failed | N2, N3 |
| 9 | Vault storage: empty | failed | S1, N4 |
| 10 | Vault storage: slow, two windows | not tested | N13, B12 |
| 11 | Cloud sync: loaded | passed | Tests with a fake Firestore |
| 12 | Cloud sync: failed | failed | M1, M9, N18 |
| 13 | Cloud sync: empty account | passed | Tests |
| 14 | Cloud sync: slow or no answer | failed | N17 |
| 15 | Breach check: loaded, failed, empty | passed | Tests with fake answers. Live: B9 |
| 16 | Breach check: slow | failed | N17 |
| 17 | Login pages: normal, two-step, split code | passed | Tests on the fake page |
| 18 | Login pages: new-password, change password | failed | M5, M6 |
| 19 | Import files: odd and broken | failed | M8, M10. The other cases pass in tests |
| 20 | Firestore rules | not tested | Read only. The last emulator run in `HANDOFF.md` passed 10 of 10 |

## Cleanup table (S2)

| # | What | Proof that nothing uses it | Risk if removed |
|---|---|---|---|
| 1 | Settings `autoSyncEnabled`, `showRecents`, `recentsMaxCount`, `sessionReunlockCooldown` | Only in `constants.js` and `settings.js` | safe: old saved values are ignored. Check `tests/settings.test.js` |
| 2 | `SYNC.DEBOUNCE_MS`, `MAX_RETRIES`, `INITIAL_BACKOFF_MS`, `MAX_BACKOFF_MS` | Only in `constants.js` | safe |
| 3 | `Vault.reorderEntries()`, `Vault.allPasswords()`, `Vault.search()` | No caller in `src/` or `tests/` | safe |
| 4 | `Vault.regenerateRecovery()`, `CloudSync.registerDevice()` | No caller in `src/`, only tests | caution: their tests go too |
| 5 | Messages `RESCHEDULE_SYNC` and `LOCK_VAULT` | The worker handles them, nobody sends them | caution: decide after M4 and N14 |
| 6 | `isTwoPane()` in `app-core.js` | No caller | safe |
| 7 | Storage keys `RECENTS`, `THEME`, `SCHEMA_MIGRATED`, `FAVICON_CACHE` | Nothing writes them | caution: a reset removes them from old installs, so keep the names there |
| 8 | `registerLocale`, `setLocale`, `getLocale`, `listLocales` | Only tests | ask Krishna: needed only if translations are planned |

## What happened to the old list

27 of its 28 items are closed. Items 7, 11, 16, 18, 21, 23, 25 and 26 had no Verified tick. Their fixes were found in the
code on 2026-12-24, by reading. Number 18 was fixed only for the fingerprint button, and the rest of it is N12. Number 17
is still open and is B9 here.
