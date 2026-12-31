# Chrome Web Store Submission Pack (Draft)

Extension version: `2.3.0`
Package command: `npm run build && npm run package:extension` -> `dist/okey-extension-v2.3.0.zip`

Run it on the personal laptop, because the zip needs the real Firebase settings in `src/lib/firebase-config.local.js`. Without that file the command stops, since such a build could never sync.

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
- Content script `<all_urls>` (`http://*/*`, `https://*/*`): Draws OKey's autofill badge on login and 2FA fields and fills credentials only after user interaction. When the user signs in with a login they typed, it offers to save it. Nothing is saved without a click, and the user can turn this off.

## Privacy practices

- Collects personal data? Only account email/display name if the user opts into Firebase cloud sync.
- Vault contents readable by developer? No (AES-256-GCM encrypted on device).
- Sold or shared with third parties? No.
- Used for ads or profiling? No.
- Optional HIBP breach check? Off by default; uses k-anonymity 5-char SHA-1 prefix only.

## Owner items still needed before submission

- [ ] At the first upload, check whether the store accepts the `key` line in the manifest. If it is refused, remove it only in `scripts/package-extension.mjs`, and add the new extension id to the Google sign-in address, because that id then changes.
- [x] Three 1280x800 pictures are in `docs/store/`.
- [ ] Publish `docs/privacy.md` at a public HTTPS URL.
- [ ] Open a developer account. It costs 5 US dollars once ([Google's page](https://developer.chrome.com/docs/webstore/register)).
- [ ] Replace `[REPLACE_WITH_SECURITY_EMAIL]` and `[REPLACE_WITH_OWNER_NAME]`.
- [ ] Upload `dist/okey-extension-v2.3.0.zip` in Chrome Web Store Developer Dashboard.
