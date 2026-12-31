# Security Policy

## Supported versions

OKey is currently pre-release on version `2.3.0`. Only the latest commit on the release branch receives security fixes.

## Reporting a vulnerability

Do not open a public GitHub issue for a security bug.

Report it privately through GitHub Security Advisories on this repository, or by email to `[REPLACE_WITH_SECURITY_EMAIL]`.

Include these details in your report:

- The version or commit hash you tested.
- Whether it affects the Chrome extension, the PWA, the Android app, Firestore rules, or the core crypto modules.
- Steps to reproduce the problem, or a small proof of concept.

You should expect an initial response after the maintainer sees the report. No bug bounty is offered at this time.

## Threat model

OKey is a zero-knowledge password and 2FA manager. The server is treated as untrusted and only ever stores encrypted payloads plus minimal routing metadata (`entryType`, `version`, `isDeleted`, `updatedAt`, `updatedBy`, `displayOrder`, `isPinned`).

### 1. Malicious page scripts (extension)

- **Risk:** A web page tries to read passwords, forge clicks on the lock icon, fake an unlock message, or steal input from the picker.
- **Controls:** The lock badge lives in a closed shadow root with inline `!important` positioning. Script-fired clicks (`event.isTrusted === false`) are ignored. Badge clicks and picker selections require IntersectionObserver v2 visibility checks. PIN entry and the login picker run in cross-origin extension iframes (`unlock.html`, `picker.html`) using `use_dynamic_url: true` and a one-shot channel token. TOTP codes are generated inside the service worker so secrets never enter page JavaScript.

### 2. Locked vault on a shared device

- **Risk:** Someone grabs an unlocked or locked device and tries to guess the 4-digit PIN or inspect storage.
- **Controls:** The PIN wraps a random 256-bit DEK using Argon2id (64 MiB, 3 iterations, 1 lane; PBKDF2-SHA256 600,000 iterations fallback). Wrong PIN attempts persist across reloads, trigger UI cooldowns, and wipe the local vault at 30 failed attempts. On lock, keys and decrypted entries are wiped from memory. The extension keeps the session key in `chrome.storage.session`. The PWA keeps its reload key in `sessionStorage` for at most 2 minutes (`SECURITY.PWA_RELOAD_KEY_SECONDS`) because page scripts can read `sessionStorage`.

### 3. Cloud or database compromise

- **Risk:** An attacker dumps Firestore or guesses a user's PIN from leaked cloud data.
- **Controls:** Entry payloads are AES-256-GCM ciphertext. The PIN wrap (`wrappedMaster`) never leaves the device and Firestore rules reject it on `vault/meta`. Only the 256-bit 24-word recovery key wrap is uploaded. Each entry seals its own `id`, `domain` and `folder` inside the ciphertext, so a dump does not show which sites a user has, and a tampered copy cannot swap payloads or spoof domains. Firestore rules restrict all paths to `request.auth.uid == uid`, cap document and payload sizes, block lower `version` and lower `recoveryVersion` writes, and refuse changing `salt` in place.

### 4. Lost or stolen device

- **Risk:** A device is lost while OKey is installed.
- **Controls:** Local entries stay encrypted at rest. Auto-lock defaults to 5 minutes (`SECURITY.DEFAULT_AUTO_LOCK_SECONDS`). Users should revoke the lost device's access by changing passwords on critical sites, signing out of the Google/Firebase account, and rotating the recovery key from another unlocked device (`Settings > Recovery key > Make new`). Remote per-device revoke is not built yet.

### 5. Lost 24-word recovery key

- **Risk:** A user loses both their PIN and their 24 recovery words.
- **Controls:** Nobody can decrypt the vault without one of those keys. If another device is still unlocked, generate new recovery words there. Otherwise, "Forgot your 24 words?" on the restore screen deletes the cloud vault (entries, settings, then meta last) after the user types `DELETE`, so a new vault can be created on the same account.

### 6. Other apps on the same phone (Android)

- **Risk:** Another app pretends to be a website or a known app to get a login, reads the clipboard, or records the screen.
- **Controls:** OKey fills only after the user unlocks the vault and picks a login. It believes the website name only from the browsers listed in `LoginForm.java`, and only when the system or an app store installed them. For every other app the choice is remembered on this device under the package name together with the signing key, so a copy with the same name gets no offer. Copied secrets are hidden from the clipboard preview and cleared after the chosen time. Screenshots are blocked, and Android backup is off (`android:allowBackup="false"`). Fingerprint unlock uses an Android Keystore key that Android deletes when a new fingerprint is added.

## Known limits

- Auto-clear clipboard in the extension uses a background alarm and does not read the clipboard first (`clipboardRead` permission is not requested). Another item copied during the clear window can also be cleared.
- On the PWA, `sessionStorage` holds the reload key for up to 2 minutes to avoid re-typing the PIN on refresh. A cross-site scripting bug on the PWA host could read it during that window.
- On Android, a paused app clears the clipboard only when it wakes up, which can be later than the chosen time.
- Entries saved by a version before 2026-12-31 keep `domain` and `folder` readable in Firestore until one updated device has unlocked and synced. Encrypted backup files made by those versions stay as they are.
- Opt-in breach checks (off by default, device-only setting) send only the first 5 uppercase hex characters of each password's SHA-1 hash to `https://api.pwnedpasswords.com/range/` with `Add-Padding: true`. Plaintext passwords never leave the device.
- Device list records under `users/{uid}/devices/{deviceId}` store only device ID, name, platform, and last-seen time.
- Firebase web API key restrictions, App Check, and publishing `firestore.rules` must be applied in the Firebase and Google Cloud consoles by the project owner.
