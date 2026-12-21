# Google Play Submission Pack (Draft)

App version: `2.3.0`
Status: Draft docs ready. Android Capacitor project, signed AAB, and screenshots still pending.

## Store listing copy

- **Short description:** Zero-knowledge encrypted password and 2FA manager with private cloud sync.
- **Full description:** OKey keeps your logins, 2FA codes, secure notes, payment cards, and identities sealed with AES-256-GCM encryption on your device. Only you hold your master PIN and 24-word recovery key. Sync privately across phone and browser through encrypted cloud storage, check password health locally, and optionally check passwords against known breaches using k-anonymity prefix queries.

## Data safety answers (draft)

- **Data encrypted in transit:** Yes (HTTPS/TLS).
- **Users can request deletion:** Yes (in-app Settings > Danger zone > Delete account).
- **Personal info (Email address, Name):** Collected only if user signs in for cloud sync; used for app functionality only; not shared.
- **Vault secrets (passwords, 2FA, notes, cards, identities):** Stored as end-to-end encrypted ciphertext unreadable by the developer.
- **Advertising ID / tracking / third-party sharing:** None.

## Content rating draft

- Utility / productivity app (no violence, gambling, user-generated public content, or ads).

## Owner items still needed before submission

- [ ] Set up Capacitor Android project and build signed release AAB.
- [ ] Capture phone/tablet screenshots and 1024x500 feature graphic.
- [ ] Publish `docs/privacy.md` at a public HTTPS URL.
- [ ] Upload AAB and complete Data safety / Content rating forms in Google Play Console.
