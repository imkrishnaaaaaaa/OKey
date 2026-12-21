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

## Data stored in cloud sync (only if you sign in)

If you sign in with Firebase Authentication (Email/Password or Google), OKey stores:
- Your account email and display name (from Firebase Auth).
- Your encrypted vault records (ciphertext only), entry ID, version, timestamps, and random device ID.
- Your vault salt, KDF parameters, and recovery-key wrap (sealed by your 24 recovery words).
- Non-sensitive app settings (device-only security toggles stay local).
- Device inventory metadata (random device ID, app/platform label, last seen time).

## Optional network features (off by default)

- **Favicons:** When enabled, OKey requests site icons from `https://www.google.com/s2/favicons` using the entry domain.
- **Breach check:** When enabled, OKey sends only the first 5 characters of each password's SHA-1 hash to `https://api.pwnedpasswords.com/range/` with padding enabled. Full passwords and full hashes never leave your device.

## No tracking or ads

OKey contains no analytics SDKs, advertising trackers, or third-party data brokers.

## Data deletion

You can delete local data anytime in Settings > Danger zone > Reset vault.
If signed in, you can delete your cloud vault, device list, and account in Settings > Danger zone > Delete account.

## Changes to this policy

Updates will be posted at [REPLACE_WITH_PRIVACY_URL] with a new effective date.
