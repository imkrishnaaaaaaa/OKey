# OKey handoff

"Your keys. Your galaxy. Sealed on this device before anything ever leaves it."

OKey is a zero-knowledge password and 2FA manager: a Chrome extension (MV3) and a PWA that share one core. Local-first, cloud sync optional, end-to-end encrypted (Argon2id PIN wrap, AES-256-GCM, 24-word recovery key). The cloud only ever sees ciphertext.

Status date: 2026-12-19. Branch `krishna/okey/release`, made from `origin/before-final` (commit `43a70c7`). The autofill fixes of 2026-12-19 are in the working tree, not committed.

Branches:

| Branch | What it holds |
|---|---|
| `krishna/okey/release` | The current work. Not pushed yet. |
| `krishna/backup/pwa-july-local` | One commit from 2026-07-05 (`cbca596`, PWA mobile layout with a bottom nav). It was never pushed and was made before the November redesign, so it clashes with every file it touches. Kept so the work is not lost. |
| `before-final` (local) | Still points at that July commit. `origin/before-final` is the November work. |
| `main`, `master` | Old. `main` has only the first commit. |

---

## Next steps, in order

1. **Try the autofill fixes in real Chrome.** Nobody has run them in a browser yet. Run `npm run build`, reload OKey on `chrome://extensions`, then check each line of "Autofill check list" below.
2. **Commit and push `krishna/okey/release`** once step 1 passes.
3. **Decide about the July PWA layout** on `krishna/backup/pwa-july-local`. The November redesign does not have its bottom nav. Either copy the idea into the new `src/pwa/app.js` by hand, or delete the branch.
4. **Split code boxes** (six boxes, one digit each). OKey shows no icon on them now, but it does not yet put one digit into each box during a fill session. Google uses one box, so Google is not affected.
5. **Cloud work** (set aside by the owner on 2026-12-19): the "Not verified yet" items 1 to 3 and the Console steps.
6. The milestones under "Pending work".

### Autofill check list (step 1)

Use a test login saved as `google.com`, with a TOTP secret, and a Google account that asks for a code.

| Check | Expected |
|---|---|
| Open `accounts.google.com` with the vault locked, click the email box | The lock icon shows. A click on it asks for the PIN. |
| Unlocked, click the lock icon once | The email is filled and "Next" is pressed (not "Forgot email?"). |
| Password page | The password is filled and "Next" is pressed (not "Forgot password?"). |
| 2-Step Verification page with the code box | The code is filled and "Next" is pressed (not "Try another way"). |
| All three pages | Done within 60 seconds of the click. If the code page comes later, the session has ended and nothing is filled. Note how long it took. |
| A site with six one-digit code boxes | No lock icon on the boxes. |
| A login form where the Sign in button is grey until you type | OKey waits up to 1.5 seconds for it, then presses it. |
| A page with a cookie banner that has "Accept and continue" | OKey never presses the banner button. |

If a step fails, open DevTools on the page and look for the element OKey should have pressed. The button choice lives in `src/extension/content/submit-button.js` (the `GO` and `NOT` word lists).

---

## Autofill fixes (2026-12-19)

The owner reported four problems: Google's login page was not recognised, the lock icon sat on small code boxes, fill and auto-submit did not work, and email then password then code logins were not handled. Causes and fixes:

| Problem | Cause | Fix |
|---|---|---|
| Google email box had no icon | A box without a password box beside it got the icon only if OKey knew a login for the site. With the vault locked that answer was "no". | Locked now counts as "maybe", so the icon shows and a click asks for the PIN. |
| One click opened the list instead of filling | One-click fill needed the exact host. A login saved as `google.com` is not the exact host of `accounts.google.com`. | New `oneClick` flag in `src/extension/background/credentials.js`: the login's domain is the page's host or a parent of it. A sibling such as `mail.google.com` still opens the list. Fill on page load still needs the exact host. |
| Next was never pressed on Google | The button search went only 5 parents up. On Google "Next" is 13 parents above the email box, with "Forgot email?" and a hidden captcha button closer. | New `src/extension/content/submit-button.js`: climbs up to 15 parents and picks by the button's words. Waits up to 1.5 seconds for a disabled button to turn on. |
| Empty password could be sent | When the password box sat outside the email box's form, OKey pressed Sign in after the email. | If a visible empty password box is on the page, OKey waits and the polling fills it, then presses Sign in. |
| Google's code box was not seen | Google names it `totpPin`. The word check did not split camelCase, so "totp" was not found. | `isOtpFieldLike` splits camelCase names into words. |
| Code page was not submitted | The code step shared the "already submitted" flag with the password step. | The fill guard has a third step, `code`, that submits once on its own. |
| Lock icon on small code boxes | Boxes with `maxlength` 1 or 2 were treated as normal boxes, even as password boxes. | `isDigitBox` in `field-kinds.js`: no icon, never a password. No icon on any box narrower than 80 px. |
| A floating label made a box "covered" | The covered-box check refused a box when its own label sat on top. | A `<label>` for that box counts as the box (`visibility.js`). |
| "Filled by OKey" with nothing filled | The toast ran every time. | It now says "OKey found no box it could fill here". |

Tests: 12 new tests in `tests/submit-button.test.js`, `tests/field-rules.test.js`, `tests/credentials.test.js` and `tests/visibility.test.js`. The Google test copies the button layout of the real `accounts.google.com` page.

---

## Where things stand (review round, 2026-11-13)

The review round is finished. Findings F1 to F117 are closed: each one was fixed by the worker and verified by the reviewer, most of them in a real Chrome with real mouse and key events. The review log (`conversation.md`) is kept on disk only, it is in `.gitignore` because it holds test accounts and local paths.

Checks, updated 2026-12-19 on `krishna/okey/release`:

| Check | Result |
|---|---|
| `npm test` | 418 pass |
| `npm run test:rules` (Firestore emulator) | 8 pass on 2026-11-13, not run again |
| `npm run build` | green, `dist/extension` and `dist/pwa` |
| Secrets | none staged, none in git history (`git log -S AIza` is empty) |

### Done in this round (highlights)

| Area | What changed |
|---|---|
| Autofill safety | Fill only on a real user click. One single click fills the one login saved for this host or a parent domain, a double click opens the picker. Auto-submit (on by default) only after a user click, once per step, never on page load. Hidden, faint, off-page or covered boxes are never filled. |
| Page attacks | The badge lives in a closed shadow root with inline `!important` placement. A badge click counts only if the browser reports it visible (IntersectionObserver v2) and it keeps its own size. A pick in the picker counts only after the panel was visible for 300 ms. "Other logins" need a second "Fill anyway" step. A forged picker frame is answered only while a real panel is open. |
| Generated passwords | The worker keeps a generated password for 10 minutes and the next page offers "Save the new password for <site>?". The page never sees it again. |
| Click rule (popup and PWA) | Click the letter icon: copies the password, then opens the site. Click the row: opens the details. No double clicks. |
| Cloud sync | Pull query `limit` fixed (it sent `{ value: 500 }`, the API wants a plain number, so pulls likely failed against real Firestore). First meta write is create-only, so two new devices cannot overwrite each other. Rules: size caps, entry id must match the doc, no lower entry version, meta cannot lower `recoveryVersion` or change `salt`. |
| Forgot the 24 words | "Welcome back" has "Forgot your 24 words?". After a warning and typing `DELETE`, it deletes the account's cloud vault (entries, settings, then meta last) and starts the new-vault steps. |
| Smaller | PIN boxes jump to "Confirm PIN" after the 4th digit. Default auto-lock is 5 minutes. PWA keeps the key across a reload for at most 2 minutes. One toast at a time, kept clear of the main button. New keyhole orb logo for the extension, the PWA and the header. Dead code removed. |

---

## Not verified yet (do these by hand)

Nobody could run these here. They need a real signed-in account or a real site.

1. **Real sync with a signed-in account.** The `limit` fix is proven only on the emulator. Sign in on the PWA and the extension, add a login on one, check it arrives on the other. Then check Firebase Console, Firestore, Data, `users/<uid>/entries/...`.
2. **"Forgot your 24 words?" live.** Use a throwaway Google account, it really deletes everything.
3. **Google sign-in inside the extension.** Needs the OAuth client below.
4. **Autofill on real sites** (Google, ServiceNow and others) and two matches on one page. See "Autofill check list" above.
5. **Clipboard clear after the popup closes** (the worker's offscreen document).
6. **Phones and touch.** Long press, coarse pointer sizes, PWA install.

---

## Pending work (from `todo.md`, with today's status)

### Milestone 1: security and trust

| Item | Status |
|---|---|
| Publish `firestore.rules`, limit the web API key, App Check | Open. The rules changed in this round and are NOT published. See Console steps. |
| `SECURITY.md` threat model and disclosure policy | Open |
| Biometric / WebAuthn quick unlock | Open |
| Vault Health dashboard | Open |
| Opt-in breach check (HIBP k-anonymity) | Open |
| In-app account deletion | Partly. "Start fresh" deletes the cloud vault data. Still open: re-authentication, deleting the user doc and the Firebase Auth user, a Settings entry point. |
| Rekey screen | Open. Note: the rules now refuse a salt change on meta, so a rekey must delete and recreate the meta (like "Start fresh" does) or the rule must allow it. |
| Device list | Open |
| Sync hardening: refuse a lower `version` | Done in the rules (not published yet) |
| Sync hardening: device id tie-break, recovery key compare-and-set, tombstone pruning | Open. The rules now refuse a lower `recoveryVersion`, which covers part of the recovery key race. |
| Extension leftovers: Google sign-in OAuth client | Open (owner step) |
| Release security: PWA headers, signed checksums | Open. CI already runs `npm audit` (blocks critical). |

### Milestone 2: PWA and APK release

All open: Cloudflare Pages deploy, store-grade manifest, install and update UX, Capacitor Android scaffold, signed APK and AAB, native secure storage and biometrics, store documents, release pipeline, Chrome Web Store pack, Google Play pack.

### Milestone 3 and engineering

All open as listed in `todo.md`: sharing and emergency access, more item types, QR scan, accessibility audit, i18n, diagnostics, more importers, password history, TypeScript, new README, one version number (`package.json` 1.0.0, `APP.VERSION` 2.3.0, manifest 1.0.0), stale notes in `revamp.md` and `checklist.md`.

### Small leftovers from this round

- The badge on web pages still uses the old padlock mark (`SVG_KEY` in `src/extension/content/content.js`).
- Old logo files are unused now: `assets/okey-mark.svg`, `assets/logo.svg`, `assets/okey-icon-tile.svg`, `assets/okey-icon-maskable.svg`. Remove when ready.
- In two-pane PWA the toast is centred on the window, not on the right pane.
- Split code boxes (six boxes, one digit each) are not filled yet. See "Next steps" item 4.
- A page that draws a sticky header over the badge makes badge clicks be refused until the badge is clear. This is the price of the covered-badge check.
- The icon PNGs were rendered once from `assets/okey-orb.svg` with headless Chrome. There is no script in the repo for it. Re-render the same way if the mark changes.

---

## Setup and run (new machine)

```bash
git clone https://github.com/imkrishnaaaaaaa/OKey.git
cd OKey
npm ci
# Copy src/lib/firebase-config.js to src/lib/firebase-config.local.js and fill it in (see below)
npm run build
npm test
npm run test:rules        # optional, needs Java 11+, downloads firebase-tools 14.27.0 through npx
```

- Extension: `chrome://extensions`, turn on Developer mode, Load unpacked, pick `dist/extension`. After a rebuild press the reload button on the OKey card.
- PWA: `python3 -m http.server 8770 --bind 127.0.0.1` inside `dist/pwa`, open `http://localhost:8770`. After a rebuild, clear the old service worker (DevTools, Application, Storage, Clear site data), or it serves the old build.

---

## Firebase values stay out of git

`src/lib/firebase-config.js` is committed with placeholders, so a fresh clone and CI always build and test. A build made from it is local-only (no cloud). The build log says which config it used.

On each machine:

1. Copy `src/lib/firebase-config.js` to `src/lib/firebase-config.local.js` (git ignores it).
2. Fill in the Firebase web config (Firebase console, project `okey-manager`, Project settings, Your apps, Web app, SDK setup) and, for the extension, `GOOGLE_EXTENSION_CLIENT_ID`. Keep both exports.
3. `npm run build`. The log should say `firebase config: src/lib/firebase-config.local.js`.

---

## Console steps (owner only, nothing deploys these automatically)

1. **Firestore**: create the database (production mode, region `asia-south1`).
2. **Rules**: publish `firestore.rules`, either `firebase deploy --only firestore:rules` (uses `firebase.json`) or by pasting the file in Firestore, Rules, Publish. Do it again after every change. Run `npm run test:rules` first.
3. **Authentication**: turn on Google and Email/Password. Authorized domains: `localhost` is there by default, add the PWA domain.
4. **Limit the web API key** (Google Cloud Console, APIs and Services, Credentials, the browser key): referrers `localhost:*`, the PWA domain, `chrome-extension://<extension id>/*`. APIs: Identity Toolkit, Token Service, Cloud Firestore only. The key is public by design, the rules protect the data.
5. **App Check** (optional, later).
6. Delete any test accounts from Authentication, Users when done.

### Google sign-in inside the extension (one-time)

The extension id is fixed by the `key` in `src/extension/manifest.json`: `fmegecgpmghgnlbjfanplfnmeoodkcpk`. The redirect address is `https://fmegecgpmghgnlbjfanplfnmeoodkcpk.chromiumapp.org/`.

1. Google Cloud Console, OAuth consent screen: in "Testing", add your Google accounts as test users.
2. Credentials, Create OAuth client ID, Web application, name "OKey extension", add the redirect address above.
3. Put the Client ID in `GOOGLE_EXTENSION_CLIENT_ID` in `src/lib/firebase-config.local.js`, `npm run build`, reload the extension.
4. If Google's page works but OKey says "Google sign-in failed": Firebase Console, Authentication, Sign-in method, Google, "Safelist client IDs from external projects", add the same Client ID.

---

## How sync and restore work (short)

- **Order:** meta check, pull, merge, push, save ledger, move cursor. Details in `docs/architecture.md` section 5.
- **Server clock:** every entry write sets `syncedAt` on the server, so device clocks do not matter.
- **Ledger:** `okey_pushed_<uid>` remembers what the cloud holds, so only changed entries are sent, 50 per commit.
- **Meta:** the first device creates it (create-only). Another salt means another vault (`VAULT_EXISTS`). The higher `recoveryVersion` wins on every device.
- **New device:** sign in, type the 24 words, choose a PIN. A backup file works the same way.
- **Lost words:** "Forgot your 24 words?" deletes the cloud vault and starts a new one. If OKey is still open on another device, make new words there instead (Settings, Recovery key, Make new).

---

## Security notes

- The PIN wrap never leaves the device. The cloud meta and the backup file hold only the 24-word recovery wrap.
- Every Firestore path is under `users/{uid}` and the rules allow only that signed-in user. Payloads are ciphertext.
- The Firebase web API key is public by design. History was checked on 2026-11-13: no real key in any commit.

---

## Key files

| File | Purpose |
|---|---|
| `src/core/vault.js` | Vault: setup, unlock, entries, merge, persistence |
| `src/core/cloud.js` | Firestore REST store (meta, settings, entries, `deleteVault`) |
| `src/core/cloud-sync.js` | Sync controller, restore, `startFresh` |
| `firestore.rules` | Cloud security rules, tested by `tests/rules/firestore-rules.test.mjs` |
| `firebase.json` | Rules path and emulator port for `npm run test:rules` and deploy |
| `src/extension/background/service-worker.js` | Message gate, fill sessions, generated-password drafts, clipboard clear |
| `src/extension/content/content.js` | Badge, fill, auto-submit, picker frame |
| `src/extension/content/submit-button.js` | Which button OKey presses after a fill |
| `src/extension/content/field-kinds.js`, `fill-guard.js` | Box types (login, code, digit) and the once-per-step submit rule |
| `src/extension/content/badge-host.js`, `visibility.js` | Shadow-root badge and the visibility checks |
| `src/extension/ui/views-auth.js` | Welcome, restore, start fresh, onboarding, lock |
| `src/extension/ui/views-vault.js` | List, detail, edit, generator, settings |
| `src/ui/app-core.js`, `src/ui/kit.js` | Shared shell and components |
| `assets/okey-orb.svg` | Source of the app icon |

## Docs to read

| File | Why |
|---|---|
| `todo.md` | Full list of future work |
| `docs/architecture.md` | Design details |
| `revamp.md` | Product spec (some notes are stale) |
| `checklist.md` | Old build checklist |
| `conversation.md` | Local only: the full review log F1 to F117 |
