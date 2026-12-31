# OKey Privacy Policy (Draft)

Effective date: [REPLACE_WITH_EFFECTIVE_DATE]
Contact: [REPLACE_WITH_SECURITY_EMAIL]

## Summary

OKey is a zero-knowledge password and 2FA manager. Your passwords, usernames,
2FA secrets, notes, cards, identities, and attachments are encrypted on your
device before leaving it. OKey cannot read your secrets.

## Data stored only on your device

- Your master PIN wrap (never uploaded to the cloud).
- Optional biometric unlock credential metadata and wrapped key (never uploaded).
- Optional local diagnostics counters (off by default, no passwords or domains).
- Optional cached breach-check hash results (off by default, cleared when turned off).
- On Android, which login you picked for which app.
- A login you just typed on a website, in memory for up to 10 minutes, so that OKey can offer to save it. It is deleted when you answer, when OKey locks, or when the browser closes. You can turn this off in Settings.
- On Android, a login you typed in another app and chose to save, in memory for up to 10 minutes, until you save it or say no.
- A scrambled mark for each site where you chose "Never" for saving logins. It does not contain the site's name.

## Data stored in cloud sync (only if you sign in)

If you sign in with Firebase Authentication (Email/Password or Google), OKey stores:
- Your account email and display name (from Firebase Auth).
- Your encrypted vault records (ciphertext only, website addresses and folder names included), entry ID, version, timestamps, and random device ID. Also the kind of item, its place in the list, and whether it is pinned or deleted.
- Your vault salt, KDF parameters, and recovery-key wrap (sealed by your 24 recovery words).
- Non-sensitive app settings (device-only security toggles stay local).
- Device inventory metadata (random device ID, app/platform label, last seen time).

## Optional network features (off by default)

- **Site icons:** When enabled, the extension saves the icon of a site when you save a login for it or visit it with a saved login. It loads the icon from the address the site gives, not from an icon service, and keeps it only on this device.
- **Breach check:** When enabled, OKey sends only the first 5 characters of each password's SHA-1 hash to `https://api.pwnedpasswords.com/range/` with padding enabled. Full passwords and full hashes never leave your device.

## No tracking or ads

OKey contains no analytics SDKs, advertising trackers, or third-party data brokers.

## Data deletion

You can delete local data anytime in Settings > Danger zone > Reset vault.
If signed in, you can delete your cloud vault, device list, and account in Settings > Danger zone > Delete account.

## Changes to this policy

Updates will be posted at [REPLACE_WITH_PRIVACY_URL] with a new effective date.
