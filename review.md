# Code diagnosis of OKey

Date: 2026-12-31
Branch: `krishna/new-release`, commit `0a2d1ea` plus the staged changes of 2026-12-31
Scope: the whole code base (`src/`, `android/`, `firestore.rules`, build scripts, workflows, docs), with most time on what is new since the last list: 2FA import, the save offer, undo, saving on Android, and the encrypted website and folder

**Verdict:** 4 must do, 10 worth noticing, 7 worth mentioning. Not ready to ship: M1 can lose a whole vault, and M2 can lose a password.

Older lists: [second list of 2026-12-24](docs/archive/review-2026-12-24-second.md), [first list of 2026-12-24](docs/archive/review-2026-12-24.md), [2026-12-21](docs/archive/review-2026-12-21.md). The numbers start again in each list.

## Progress

<!-- progress:start (the reviewer writes this part) -->
<!-- progress:end -->

## Rules for this file

1. The worker takes the items from top to bottom: M first, then N, then S.
2. For each fix, write a test that fails before the fix and passes after it. The reviewer runs it.
3. When the fix is done, the worker ticks **Marked as complete** and writes one line after "Worker note": the files and the test.
4. Only the reviewer ticks **Verified**, after running the proof again. The reviewer also updates the progress table. If something is wrong, the reviewer clears **Marked as complete** and writes the reason after "Reviewer note".
5. Do not renumber or rewrite items, and change only your own lines, because two sessions write in this file. If an item is wrong or needs a decision by Krishna, leave the box empty and say so in the worker note.
6. The browser checks (B) are done on the personal laptop. No browser was used for this diagnosis.
7. Git tracks this file. Write no account names, passwords or local paths in it.

## Checks that were run (2026-12-31)

| Check | Result |
|---|---|
| `npm test` | 766 of 766 passed |
| `npm run typecheck` | 0 errors |
| `npm run check:contrast` | 10 of 10 passed |
| `node scripts/render-icons.mjs --check` | 33 icons present |
| `npm run build`, `npm run test:rules`, `npm run test:local`, `npm run test:android` | not run in this pass. `HANDOFF.md` says that all passed on 2026-12-31 |
| Real browser or phone | not used, see the B items |

"Ran it" in a proof means that the real module ran in Node with storage and network kept in memory. The new browser and Android tests were read by name, not line by line.

---

## Must do

### M1. A second open tab can destroy the vault after a rekey

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:371-384` (`changeMasterPassword`), `src/core/vault.js:395-410` (`prepareRecoveryKey`), `src/core/vault.js:434` (`prepareRekey`), `src/ui/app-core.js:475-480` (`lockChannel`)
- **Problem:** A rekey in one tab gives the vault a new key and a new salt. Other open tabs are not locked and keep the old key. `_writeRecords` refuses to save under an old salt, but the three functions above do not check it. The PIN check in the dialogs passes, because it reads the new keys from storage. Then the old key is written over the new one.
- **Example:** Two OKey tabs are open. The user runs Rekey in tab A, then Change PIN in tab B. After that the new PIN opens an empty vault, the old PIN is refused, and the 24 new words are refused too. Without a cloud copy every login is lost. With "Make new" recovery words in tab B, the PIN still works, but the words the user just wrote down open nothing. By reading: the next sync also sends that broken recovery wrap to the cloud, because its version is higher.
- **Fix:** Add one check that compares the stored salt with `this._salt` and throws the same "changed in another window" error as `_writeRecords`. Use it in all three functions, for `prepareRecoveryKey` inside `commit()`, and in the same web lock (`okey-vault-save`) as the write. Also tell the other tabs to lock when a rekey has worked, over the existing `okey-lock` channel.
- **Verify with:** Test with two `Vault` objects on one storage: A rekeys, then B calls each of the three. All three must refuse, and the PIN and the words from A must still open every login. Run Rekey in B also with `REKEY_PREVIOUS_KEYS` removed, as after a finished cloud sync. Browser: B1.
- **Proof:** Ran it in Node. Change PIN: 0 logins readable, 3 unreadable, both the old PIN and the new words refused. New recovery key: the new words refused. Rekey after a finished cloud sync: 1 of 2 logins unreadable.
- **Worker note:** `src/core/vault.js` (`_assertSameKey`, `inSaveLock`), `src/ui/app-core.js` (`lockOtherWindows`), `views-vault.js`. Tests: `tests/two-windows.test.js`, and two real tabs in `tests/local/web-more.test.mjs`.
- **Reviewer note:**

### M2. An open window overwrites a password that another window just saved

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:721-745` (`_applyUpdate`), `src/core/vault.js:1080-1083` (`_writeRecords`), `src/pwa/views-autofill.js:134-149`
- **Problem:** Every window has its own copy of the vault in memory and never reads newer records from the disk. When it changes a login, it raises its own old version by one. That is the same number as on the disk, and `_writeRecords` lets the own copy win on a tie. The other window's change is gone, and the lost password is not in the history either.
- **Example:** On Android, OKey is open in the background. The user changes a password in another app and saves it with "Save to OKey?". That screen is a second OKey window. Back in OKey the login still shows the old password. The user presses the star. Now the old password is saved again and the new one is lost, so the user is locked out of that account. Two tabs of the web app do the same.
- **Fix:** Take in newer records from the disk before a change is applied, as `prepareRekey` does already (`vault.js:467`), in every function that changes a login. Also do it when the window is shown again (`visibilitychange` and `resume` in `app-core.js`), so that the list is correct before the user acts.
- **Verify with:** Test with two `Vault` objects on one storage: A changes the password, then B sets the star. The new password and the star must both be there. The same for delete, undo and import. Browser: B2.
- **Proof:** Ran it in Node: after the star the disk held the old password, with 0 entries in the history. After a save in the other window the open one still listed the old password and did not list a new login.
- **Worker note:** `src/core/vault.js` (`refreshFromDisk`, called by every change and by a sync), `src/ui/app-core.js` (`showNewest`). Tests: `tests/two-windows.test.js`, `tests/local/web-more.test.mjs`. `tests/sync-hardening.test.js` changed memory only, so it now saves that state too. B2 was not run on Android.
- **Reviewer note:**

### M3. A full disk locks the user out after the update

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:288` (`_activateWithDek`), `src/core/vault.js:308-314` (`_resealLegacy`)
- **Problem:** The new version encrypts the website and folder of an old vault at the first unlock. When that save fails, `unlock()` throws, although the PIN was right and all logins are already open in memory. The restore path at line 189 ignores this error on purpose, but the unlock path does not. In the extension `openTransientVault` returns null, so OKey acts as if it were locked.
- **Example:** A phone has no free space. OKey updates itself. The user types the right PIN and gets `QuotaExceededError`, every time. They cannot read one password until they free space, and the message does not say so.
- **Fix:** Catch the error in `_activateWithDek` as line 189 does. The conversion then runs again at the next unlock. Nothing is lost, because the next save seals the entries anyway.
- **Verify with:** Test: make an old style vault, let writes of `VAULT_DATA` throw, unlock. It must open, and a later unlock with working storage must seal the entries.
- **Proof:** Ran it in Node: `unlock threw: QuotaExceededError`, the vault stayed open in memory with 1 login, and the next try failed the same way.
- **Worker note:** `src/core/vault.js` (`_activateWithDek`). Test: `tests/sealed-names.test.js`.
- **Reviewer note:**

### M4. Saving a form wipes what a sync brought in meanwhile

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:589-592` (`renderEdit` reads the login once), `src/extension/ui/views-vault.js:835`
- **Problem:** The form keeps the values from the moment it was opened, and Save writes all of them back. A sync that runs meanwhile can bring a newer copy of the same login. Save then replaces every field with the old value, without a word. Only the password survives, in the history.
- **Example:** The user adds backup codes to the notes of a login on the phone. Then they open OKey on the laptop, which starts a sync, and at once press Edit on that login and change its name. The notes are empty again on every device.
- **Fix:** Remember the version of the login when the form opens. At Save, send only the fields that the user changed, compared with the values at the start. If the same field changed on both sides, ask which one to keep.
- **Verify with:** UI test: open the form, change the notes in the vault, change only the name in the form, save. Both changes must be there.
- **Proof:** Ran it with the real form in the fake DOM: after Save the notes and the folder were empty and the password was the old one. The newer password was only in the history.
- **Worker note:** `src/extension/ui/views-vault.js` (`collect`, `changesFor`, `pickVersion`). Only changed fields are saved, and the user picks when both sides changed the same one. Test: `tests/review-screens.test.js`.
- **Reviewer note:**

---

## Worth noticing

### N1. A rekey right after the update drops a change made on another device

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:573` (`mergePreviousKeyRecords`), `src/core/vault.js:313`
- **Problem:** The rekey finds changes of other devices by the version number and takes away one step per rekey. The new conversion of old vaults also raises the version by one, and that step is not counted. So a real change on the other device looks old and is replaced.
- **Example:** The password was changed on the phone and synced. The laptop updates OKey and unlocks it offline, then runs Rekey, then goes online. The laptop's old password replaces the new one in the cloud. Before this version the same steps kept the new password.
- **Fix:** On the same or a close version compare the date too. The conversion keeps the date on purpose, so the date before the rekey says which copy is newer. Another way is to write how many steps came from the conversion.
- **Verify with:** Test: as `tests/rekey-safety.test.js`, with an old style vault on the device that rekeys. The change of the other device must win.
- **Proof:** Ran it in Node: with a new vault the result was `NEW-from-B`, with a converted one it was the old password and an empty history.
- **Worker note:** `src/core/vault.js`. A rekey no longer changes the date, and `mergePreviousKeyRecords` uses the normal rule, version and then date. Test: `tests/sealed-names.test.js`.
- **Reviewer note:**

### N2. 2FA links from a file do not join their login, and links that count up vanish

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-vault.js:1528-1537`, `src/core/import-export.js:358,430`
- **Problem:** Settings > Import 2FA codes puts a code into the saved login. Settings > Import with a text file of the same links does not use that plan, so each code becomes a separate entry that OKey never fills. Both ways ignore `otpauth://hotp/` links without a word, because the search only looks for `totp`. `HANDOFF.md:204` says that an import tells the user. The counts of skipped and broken codes are thrown away for files.
- **Example:** The user exports 20 codes from another authenticator app as a text file and imports it. OKey says "Imported 19 items". The missing one is a counter code, and the user deletes the old app.
- **Fix:** Use `readOtpLinks` and `planOtpImport` for files of the kind `otp` too. Let the search also find `hotp` links and count them as skipped, so that the text that exists already is shown.
- **Verify with:** Test: a file with one `totp` link for a saved login and one `hotp` link. The code joins the login, and the message names 1 left out. Paste only a `hotp` link in the 2FA dialog: it must say why nothing is found.
- **Proof:** Ran it in Node: the file made a second entry `GitHub (me@x.com)`, while the plan for the same text said `join`. A pasted `hotp` link gave 0 found, 0 skipped, 0 broken.
- **Worker note:** `src/core/import-export.js` (`readOtpLinks`), `views-vault.js` (`saveOtpPlan`, `leftOut`). Tests: `tests/import-2fa-keys.test.js`, `tests/review-screens.test.js`.
- **Reviewer note:**

### N3. An import keeps 2FA keys that can never work, without a warning

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/import-export.js:98` (LastPass), `src/core/import-export.js:141-149` (`readTotp`), `src/extension/ui/views-vault.js:829`
- **Problem:** The new warning appears only when a link cannot be read. A key that is readable but useless is saved as it is: a Steam key (`steam://...`), a key with dashes, one with wrong letters, or one under 16 characters. LastPass values skip `readTotp`, so a whole `otpauth://` link is saved as the key. The login then shows no code, and it cannot be edited any more, because the form refuses the key.
- **Example:** The user moves from Bitwarden with a Steam login. OKey says "Imported 40 items". There is no code for Steam. When they change the notes of that login, OKey says "That secret is not valid Base32".
- **Fix:** Check the key with `isValidTotpSecret` in `readTotp`, and mark it `lostTotp` when it fails. Take dashes out first, because `ABCD-EFGH` is a normal way to write a key. Use `readTotp` for LastPass. Put the unusable text in the notes, so nothing is lost. Count only rows that were imported, and show the warning also when no row was.
- **Verify with:** Test each of the five values above through Bitwarden, LastPass and OKey CSV. Then open and save the login in the form.
- **Proof:** Ran it in Node: `steam://ABCDEFGH`, `JBSW-Y3DP-EHPK-3PXP`, `notakey!` and `JBSWY3DP` were all saved with `lostTotp` not set and no code shown. LastPass saved the whole link.
- **Worker note:** `src/core/import-export.js` (`withTotp`), `src/core/totp.js`, `views-vault.js`. Tests: `tests/import-2fa-keys.test.js`, `tests/review-screens.test.js`.
- **Reviewer note:**

### N4. A saved 2FA code without a password blocks "Save this login"

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/vault.js:624-637` (`_checkDuplicateCredential`), `src/extension/background/service-worker.js:541-551`, `src/pwa/views-autofill.js:142`
- **Problem:** The save offer looks for a login of the type `password`. A 2FA-only entry with the same website and user name is not found, so OKey offers to save a new login. The vault then refuses it, because its own check looks at every type. The Android save screen uses the same two steps.
- **Example:** The user has a 2FA-only entry for `github.com` and `me@x.com`. They sign in on GitHub and press Save. OKey says "Could not save: A credential with this domain and username already exists". It says that at every sign-in.
- **Fix:** When the only match is a 2FA-only entry, put the password into that entry and make it a normal login. The offer should then say Update.
- **Verify with:** Add a case to `tests/save-offer.test.js` with a 2FA-only entry, and one to `tests/autofill-picker.test.js`. The result is one login with password and code.
- **Proof:** Ran it in Node: `added: 0`, with that message.
- **Worker note:** `src/extension/background/credentials.js` (`savedLoginFor`, `updatePassword`), used by the worker and the Android screen. Tests: `tests/save-offer.test.js`, `tests/autofill-picker.test.js`.
- **Reviewer note:**

### N5. A typed login with no readable user name replaces another account's password

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/background/credentials.js:60-66` (`savedLoginFor`), `src/extension/content/content.js` (`showSaveOffer`), `src/pwa/views-autofill.js:126-132`
- **Problem:** When OKey cannot find the user name on the page, and one login is saved for the site, it offers to update that login. This is right on a "change password" page. On a sign-in page it can be another account. The offer names only the website, so the user cannot see which account will change.
- **Example:** One login, `alice`, is saved for a shop. A second person signs in as `bob` on a page whose name box OKey does not know. The offer says "Update the saved password for shop.com?". After Update, `alice` has the password of `bob`. The old one is in the history.
- **Fix:** Tell the two pages apart: a change page has a new password box or two password boxes. On a plain sign-in page without a name, offer a new login instead. The page can read the offer, so do not show the saved name there. Say "your only saved login" in the text.
- **Verify with:** Two tests in `tests/save-offer.test.js`: a sign-in page without a name must not update, and a change page still must.
- **Proof:** Ran `savedLoginFor` in Node with an empty name: it returned `alice`. The text of the offer was read in the code.
- **Worker note:** `credentials.js`, `content.js` (`changing`), `generated-draft.js`. The Android screen puts the name of the only saved login into the box, so the user sees whose password changes. Tests: `tests/save-offer.test.js`, `tests/autofill-picker.test.js`, `tests/local/extension.test.mjs`.
- **Reviewer note:**

### N6. Site icons can load from almost no website

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/favicons.js:107`, `src/extension/manifest.json` (no `host_permissions`)
- **Problem:** The worker loads the icon with `fetch` from the address of the website. An extension may read an answer from another website only with a host permission, or when that website allows everybody. The manifest has none, and most sites do not send that header for icons. The error is caught without a word, so the switch is on and nothing happens. `docs/privacy.md` describes the feature as working.
- **Example:** The user turns on Site icons and visits ten saved sites. The list still shows letters for all or nearly all of them.
- **Fix:** Chrome has an own store of icons for extensions: the `favicon` permission and the `_favicon/` address. It needs no request to the website. Check first if it adds a warning at install. If it does not fit, remove the switch.
- **Verify with:** Browser: B3. In Node only the fake `fetch` can be tested, and that is why the tests pass.
- **Proof:** Read in the code and in [Chrome's page about network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests). Not tried in a browser.
- **Worker note:** `src/core/favicons.js`, `src/extension/manifest.json` (`favicon`). Tried in a test browser: Chrome gives the icon without a content type, and the permission adds no warning at install (`chrome.management.getPermissionWarningsByManifest`). Tests: `tests/favicons.test.js`, `tests/local/extension.test.mjs`. The sentence in `docs/privacy.md` and a line for the new permission in the store text wait for Krishna.
- **Reviewer note:**

### N7. A typo in the first PIN of a new vault leaves no way back

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-auth.js:336-353` (`pinStep`)
- **Problem:** The second screen asks for the same PIN again. If the typo was in the first one, the user cannot know what they typed, so no answer can match. The screen has one button, Create vault, and no Back.
- **Example:** The user wants 1234 and types 1243 on the first screen. On the second screen 1234 fails for ever with "PINs do not match". In the web app only a page reload helps.
- **Fix:** Add a Back button to the second screen, or go back to the first screen after a mismatch. Do the same in Change PIN (`views-vault.js:1449`), where the user must close the dialog.
- **Verify with:** UI test: a wrong first PIN, a mismatch, Back, then the right PIN twice makes the vault.
- **Proof:** Ran the real screen in the fake DOM: after the mismatch the only button was `Create vault`.
- **Worker note:** "Choose another PIN" in `views-auth.js` and `views-vault.js`. Test: `tests/review-screens.test.js`.
- **Reviewer note:**

### N8. SECURITY.md still says that website and folder are not encrypted

- [x] Marked as complete
- [ ] Verified
- **Where:** `SECURITY.md:23`, `SECURITY.md:60`, against `SECURITY.md:38`
- **Problem:** The website and the folder are encrypted since 2026-12-31. Line 38 says so. Lines 23 and 60 still list both as open data in the cloud. A security text that contradicts itself is not trusted. It also does not say that old copies stay open in the cloud until one updated device has synced.
- **Example:** A reader checks what the cloud can see, reads line 60, and believes that their list of websites is visible.
- **Fix:** Take `domain` and `folder` out of line 23. Replace line 60 with the real limit: entries of an older version stay open until an updated device syncs them.
- **Verify with:** Search `SECURITY.md` for `domain` and compare each line with `META_KEYS` in `src/core/vault.js`.
- **Proof:** Read both files.
- **Worker note:** `SECURITY.md`, compared with `META_KEYS`.
- **Reviewer note:**

### N9. 2FA links are read wrong in Chrome 110 to 129

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/totp.js:168-194` (`parseOtpAuthUri`), `src/extension/manifest.json:7` (`minimum_chrome_version` 110)
- **Problem:** Before version 130 Chrome did not split addresses such as `otpauth://totp/GitHub:me` into host and path. The host is empty there, and the path starts with `//totp/`. OKey allows Chrome 110 and newer. The new `hotp` check reads the host, so it lets such a link pass, and the site name gets a wrong start.
- **Example:** In Chrome 120 the user scans a QR code. The site name becomes `/totp/GitHub`. A counter code is accepted and shows wrong codes.
- **Fix:** Read the kind and the label from the text with a pattern, not from `url.hostname`. `parseDeepLink` in `src/pwa/lib/native-bridge.js` handles both forms already. Or raise the minimum version to 130. An old Android WebView has the same problem.
- **Verify with:** Test with a stand-in for `URL` that gives an empty host, as old Chrome does.
- **Proof:** Simulated in Node with such a stand-in: issuer `/totp/GitHub`, and the `hotp` link accepted. The version comes from [the Chrome team's notice](https://groups.google.com/a/chromium.org/g/blink-dev/c/svzicLXbKjw) and [a Chrome 130 bug report](https://issues.chromium.org/373928202). No old Chrome was started.
- **Worker note:** `src/core/totp.js` (`parseOtpAuthUri`) reads the text itself. Test: `tests/import-2fa-keys.test.js` with a stand-in for `URL`.
- **Reviewer note:**

### N10. A Bitwarden import keeps only the first website of a login

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/core/import-export.js:322`
- **Problem:** A Bitwarden login can have several addresses. OKey takes the first and drops the others without a word. Then it does not fill on those sites. The old passwords in the file are dropped too.
- **Example:** One company login is saved in Bitwarden for `a.com` and `b.com`. After the import OKey offers nothing on `b.com`.
- **Fix:** Put the other websites into `matchPatterns` (`b.com/*`), which the matcher already understands. Bring over `passwordHistory` as well. If something does not fit, say it after the import.
- **Verify with:** Test: a login with two addresses is found by `matchDomain` for both.
- **Proof:** Ran it in Node: the result had `a.com` and no trace of `b.com`.
- **Worker note:** `src/core/import-export.js` (`bitwardenSites`). What does not fit goes to the notes. Test: `tests/import-2fa-keys.test.js`.
- **Reviewer note:**

---

## Worth mentioning

### S1. A second message takes the focus from the Undo button

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/ui/kit.js:100` (`toast`)
- **Problem:** When another message comes, the box with Undo is taken out of the page and put back. A browser then drops the keyboard focus and plays the entrance again.
- **Example:** The user deletes a login, presses Tab to reach Undo, and another message shows. Enter does nothing.
- **Fix:** Remove only the old plain message and add the new one. Leave the Undo message where it is.
- **Verify with:** UI test: the Undo element is never removed while a plain message comes and goes.
- **Proof:** Read in the code.
- **Worker note:** `src/ui/kit.js`. Tests: `tests/review-screens.test.js`, and the real focus in `tests/local/web-more.test.mjs`.
- **Reviewer note:**

### S2. The Diagnostics switch can show the wrong state

- [x] Marked as complete
- [ ] Verified
- **Where:** `src/extension/ui/views-diagnostics.js:20-27`
- **Problem:** All other switches go back and say why when the save fails. This one does not catch the error.
- **Example:** The disk is full. The switch turns on, nothing is saved, and no message shows.
- **Fix:** Use the same `catch` as the switches in `views-vault.js`.
- **Verify with:** UI test with a storage that refuses to save.
- **Proof:** Read in the code.
- **Worker note:** The cause was in `src/ui/app-core.js`: a setting stayed changed in memory when the save failed. `storeSettings` takes it back, for every switch. Test: `tests/review-screens.test.js`.
- **Reviewer note:**

### S3. Unused texts and constants

- [x] Marked as complete
- [ ] Verified
- **Where:** See the cleanup table
- **Problem:** 14 texts in `src/core/locales/en.js` and one constant have no reader.
- **Example:** A person changes the text `settings.security` and nothing changes on the screen.
- **Fix:** Remove what the cleanup table lists as safe.
- **Verify with:** `npm test` and `npm run typecheck` after the removal.
- **Proof:** Searched by name in `src/` and `tests/`.
- **Worker note:** All three rows are removed. No text has a placeholder now, so `t()` lost that part.
- **Reviewer note:**

### S4. Notes for the next developer that are not true any more

- [x] Marked as complete
- [ ] Verified
- **Where:** `docs/architecture.md:73`, `HANDOFF.md:18-32,89,156`, `BACKLOG.md:102,122`
- **Problem:** Architecture says that sign-out clears the session key, but the vault stays open after a sign-out. HANDOFF line 89 says that a tag makes a release with the zip, while the workflow stops on purpose. HANDOFF line 156 says that no finding is verified. Its table shows the numbers of 2026-12-25 under a text about 2026-12-31. BACKLOG says 761 tests, there are 766. Links to numbers such as N25 or B9 in `review.md` now belong to `docs/archive/review-2026-12-24-second.md`.
- **Example:** The next developer pushes a tag and waits for a release that cannot come.
- **Fix:** Correct these lines and point the old numbers to the archive.
- **Verify with:** Read each line again next to the code.
- **Proof:** Read the files, and counted the tests.
- **Worker note:** All lines corrected, in `HANDOFF.md`, `BACKLOG.md` and `docs/architecture.md`.
- **Reviewer note:**

### S5. The store text says that OKey fills only after a click

- [ ] Marked as complete
- [ ] Verified
- **Where:** `docs/chrome-web-store.md:12-13,23`
- **Problem:** With "Fill single match" on, OKey fills when the page opens. The switch is off by default, but the store compares this text with what the extension does. This text is for customers, so Krishna decides.
- **Example:** A store reviewer turns the switch on and sees a fill without a click.
- **Fix:** Ask Krishna to approve one more sentence, for example: "An option, off by default, fills a single exact match when the page opens."
- **Verify with:** Compare the text with `DEFAULT_SETTINGS`.
- **Proof:** Read the text and `triggerSingleMatchAutofill` in `content.js`.
- **Worker note:** Waits for Krishna. The sentence above is proposed to him.
- **Reviewer note:**

### S6. The store may refuse the `key` line in the manifest (old S18)

- [ ] Marked as complete
- [ ] Verified
- **Where:** `src/extension/manifest.json:8`, `scripts/package-extension.mjs`
- **Problem:** This shows only at the first upload. Without the line the extension gets another id, and Google sign-in depends on that id.
- **Example:** The upload fails with a message about the `key` field.
- **Fix:** If it is refused, take the line out only in the packaging script and add the new id to the Google sign-in address.
- **Verify with:** The first upload.
- **Proof:** Not proven. It waits for Krishna.
- **Worker note:** Waits for the first upload.
- **Reviewer note:**

### S7. Owner details are still missing in the legal texts (old S19)

- [ ] Marked as complete
- [ ] Verified
- **Where:** `LICENSE:3`, `SECURITY.md:11`, `docs/privacy.md:3-4,48`, `docs/terms.md:3-4,29`, `docs/delete-account.md:3`
- **Problem:** The texts hold `[REPLACE_WITH_...]`. The build leaves the pages out for that reason, and both stores ask for a public privacy page.
- **Example:** The web app has no privacy page to link to.
- **Fix:** Krishna gives the owner name, the start date, the security email and the address of the privacy page. Then the worker fills them in.
- **Verify with:** `npm run build` no longer lists pages as not published.
- **Proof:** Read the files. It waits for Krishna.
- **Worker note:** Waits for Krishna: owner name, start date, security email, address of the privacy page.
- **Reviewer note:**

---

## Browser checks for the personal laptop

Use a throwaway vault, and a throwaway account where sync is needed. Build and load the newest version first (`HANDOFF.md`). Tick the box only when the result matched. After "Result" write the date, the browser or phone, and what you saw.

### B1. Two tabs and a rekey (M1)

- [ ] Checked in browser
- **Setup:** Web app, throwaway vault with 3 logins, open and unlocked in two tabs. Do it after the fix of M1.
- **Do:** Run Rekey in tab A and keep the new words. Look at tab B. Then try Change PIN there.
- **Expected:** Tab B is locked, or refuses with a clear message. The PIN and the new words open all 3 logins.
- **Result:** 2026-12-31, automatic test in Chromium (`tests/local/web-more.test.mjs`): tab B locked after the rekey, and the PIN opened all 3 logins there. The new words were not typed in.

### B2. OKey open while another app saves a password (M2)

- [ ] Checked in browser
- **Setup:** Android phone or emulator, "Fill in other apps" on, OKey open and unlocked in the background.
- **Do:** Change the password of a saved login in another app and save it with "Save to OKey?". Go back to OKey and open that login. Press the star.
- **Expected:** The new password shows at once, and it is still there after the star.
- **Result:**

### B3. Site icons (N6)

- [ ] Checked in browser
- **Setup:** Extension, Site icons on, logins saved for 10 well known sites.
- **Do:** Visit each site, then open the popup. Look at the console of the service worker.
- **Expected:** Write down how many icons show, and which errors the console has.
- **Result:** 2026-12-31, automatic test in Chromium on a made-up site: its icon was stored, and a page without an icon kept its letter. Ten real sites are still open.

### B4. Samsung phones

- [ ] Checked in browser
- **Setup:** A Samsung phone with Samsung Internet, "Fill in other apps" on.
- **Do:** Open a login page in Samsung Internet and tap the user name box.
- **Expected:** "Fill with OKey" shows. OKey now ignores apps signed with the key of the phone. If Samsung signs its browser with that key, OKey does not show.
- **Result:**

### B5. Fingerprint on real devices (old B10)

- [ ] Checked in browser
- **Setup:** Web app over https on a Mac, on Windows, and on an Android phone.
- **Do:** Turn it on, lock, and unlock with finger or face.
- **Expected:** It works, or shows the right message for that device. Note each device.
- **Result:**

### B6. Screen reader (old B11)

- [ ] Checked in browser
- **Setup:** Settings, the edit form, the picker and the unlock window with VoiceOver or TalkBack.
- **Do:** Go through every switch and box with Tab.
- **Expected:** Each one says its name and shows the focus.
- **Result:**

### New findings from the browser

Number them R1, R2, and so on. For each one write what you did, what happened, what you expected, and the browser or phone.

---

## Break-it checklist

By code reading or by running modules in Node. No real browser or phone was used.

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Fast actions | passed | By code reading: the new buttons (Undo, Import, Save on Android) lock while they work |
| 2 | Cancel twice | passed | By code reading: `guardLeaving` asks, and closing Rekey early changes nothing |
| 3 | Keyboard only | failed | S1 (focus on Undo), N7 (no way back). Screen reader: B6 |
| 4 | Shown state against real state | failed | M2 (old password shown), N6 (icons), N8 (security text), S2 (Diagnostics) |
| 5 | Every reader of every saved key | failed | M1 (salt), N3 (`totpSecret`), N1 (`version`) |
| 6 | Reused components | passed | By code reading: forms and dialogs are made new each time |
| 7 | Vault storage: loaded | passed | Tests, and an old vault is converted (`tests/sealed-names.test.js`) |
| 8 | Vault storage: failed write | failed | M3 |
| 9 | Vault storage: empty | passed | Tests |
| 10 | Vault storage: two windows | failed | M1, M2 |
| 11 | Vault storage: slow | not tested | No test makes the storage slow |
| 12 | Cloud sync: loaded | failed | M4 (open form), N1 (rekey after the update) |
| 13 | Cloud sync: failed | passed | Tests. The browser tests for a broken server were not repeated here |
| 14 | Cloud sync: empty account | passed | Tests |
| 15 | Cloud sync: slow | passed | By code reading: each call ends after 30 seconds |
| 16 | Breach check: all states | passed | Tests and code reading |
| 17 | Save offer: new, changed, refused, locked | failed | N4, N5 |
| 18 | Import files: odd and broken | failed | N2, N3, N10 |
| 19 | 2FA links | failed | N2, N9 |
| 20 | Android: fill and save | failed | M2, N4. Samsung: B4 |
| 21 | Firestore rules | passed | By code reading. The rules did not change, and the emulator run was not repeated |

---

## Cleanup table (S3)

| # | What | Proof that nothing uses it | Risk if removed |
|---|---|---|---|
| 1 | `app.name`, `nav.*` (5 texts), `settings.sync`, `settings.data`, `settings.danger`, `settings.diagnostics`, `type.totp`, `qr.unsupported` in `src/core/locales/en.js` | No `t('...')` call and no test names them | safe: plain texts |
| 2 | `settings.security`, `health.issues` in the same file | Only a test names them | caution: change that test to a text that is used |
| 3 | `APP.SCHEMA_VERSION` in `src/core/constants.js` | No reader in `src/` | safe: `ENTRY_SCHEMA_VERSION` is the one in use |

Keep `RECENTS`, `THEME` and `SCHEMA_MIGRATED` in `STORAGE_KEYS`. Nothing writes them, but a reset uses the names to clean old installs.

---

## What happened to the old list

53 of its 55 findings are verified. N25, N26 and S17 waited for the reviewer and were checked on 2026-12-31. S18 is now S6 and S19 is now S7. Both wait for Krishna.

Of its open browser checks, B2 and B7 are now automatic tests in `tests/local/`, and `HANDOFF.md` says that they pass. B9 was answered by the real service on 2026-12-25, also according to `HANDOFF.md`. B10 is now B5, and B11 is now B6.
