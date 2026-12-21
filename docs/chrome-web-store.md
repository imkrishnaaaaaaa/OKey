# Chrome Web Store Submission Pack (Draft)

Extension version: `2.3.0`
Package command: `npm run build && npm run package:extension` -> `dist/okey-extension-v2.3.0.zip`

## Single-purpose statement

OKey is a zero-knowledge password and two-factor authentication (2FA) manager
that stores encrypted credentials, generates strong passwords and TOTP codes,
and fills login forms only when the user asks.

## Permission justifications (matches `src/extension/manifest.json`)

- `storage`: Stores the encrypted vault, KDF settings, and user preferences locally on the device.
- `alarms`: Runs scheduled auto-lock, clipboard clearing, and optional background cloud sync.
- `idle`: Detects when the user steps away so the vault locks automatically.
- `tabs`: Reads the active tab's hostname to match saved logins and opens saved sites when clicked.
- `offscreen`: Clears copied passwords from the clipboard after the popup closes using an offscreen document.
- `clipboardWrite`: Copies passwords, usernames, and 2FA codes when the user clicks copy.
- `identity`: Supports optional Google sign-in for Firebase cloud sync.
- Host permission `https://www.google.com/s2/favicons*`: Fetches website icons only when the user turns on the optional Favicons setting (off by default).
- Content script `<all_urls>` (`http://*/*`, `https://*/*`): Draws OKey's autofill badge on login and 2FA fields and fills credentials only after user interaction.

## Privacy practices

- Collects personal data? Only account email/display name if the user opts into Firebase cloud sync.
- Vault contents readable by developer? No (AES-256-GCM encrypted on device).
- Sold or shared with third parties? No.
- Used for ads or profiling? No.
- Optional HIBP breach check? Off by default; uses k-anonymity 5-char SHA-1 prefix only.

## Owner items still needed before submission

- [ ] Capture 1280x800 or 640x400 store screenshots from real Chrome.
- [ ] Publish `docs/privacy.md` at a public HTTPS URL.
- [ ] Replace `[REPLACE_WITH_SECURITY_EMAIL]` and `[REPLACE_WITH_OWNER_NAME]`.
- [ ] Upload `dist/okey-extension-v2.3.0.zip` in Chrome Web Store Developer Dashboard.
