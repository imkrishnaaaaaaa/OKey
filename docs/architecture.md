# OKey: Architecture

Version `2.3.0`. Zero-knowledge vault, Firebase Auth, Firestore sync, light-only UI.
The server is untrusted: it stores ciphertext plus non-sensitive metadata and
can never read a single secret. Target platforms: Chrome extension (MV3), PWA
(Cloudflare Pages), and the Android app (Capacitor).

---

## 1 · System overview

```
┌───────────────────────────── Chrome Extension ─────────────────────────────┐
│  popup (Nebula UI)          content script            service worker       │
│  ┌──────────────┐           ┌──────────────┐          ┌─────────────────┐  │
│  │ views/router │           │ smart badges │          │ alarms, lock,   │  │
│  │ auth state   │           │ glass picker │          │ clipboard, sync │  │
│  │ cloud client │           │ autofill     │          │ scheduler       │  │
│  └──────┬───────┘           └──────┬───────┘          └────────┬────────┘  │
│         │        shared core (ES modules, unchanged crypto):             │
│         │  Vault · AES-256-GCM · Argon2id · TOTP · domain-matcher · schema│
└─────────┼──────────────────────────┼───────────────────────────┬─────────┘
          ▼                          ▼                           ▼
    Firebase Auth              web page DOM                chrome.storage.*
    (Google / email+pw)        (untrusted)                 local · session
          │
          ▼
┌───────────────────────────── Firestore ────────────────────────────────────┐
│  users/{uid}/vault/{meta,settings} + users/{uid}/entries/*  ← ciphertext   │
│  Security Rules: request.auth.uid == uid                                   │
└────────────────────────────────────────────────────────────────────────────┘
```

## 2 · Trust boundaries

| Boundary | Threat | Control |
|---|---|---|
| Web page → content script | page reads secrets/PIN | PIN entry in extension iframe; badges never expose secrets; TOTP codes computed SW-side |
| Content script → SW | forged messages | `sender.id === chrome.runtime.id` + tab-scoped URL from `sender.tab.url` |
| Client → Firestore | other users' data | Security Rules keyed on uid; E2E ciphertext regardless |
| Firestore compromise | mass credential theft | payloads are AES-256-GCM envelopes; keys derive on-device only |

## 3 · Crypto data flow

```
master PIN ──Argon2id(salt)──► KEK ──unwrap──► DEK (RAM/sessionStorage only)
                                                 │
entry fields ─────────────AES-256-GCM(DEK)──────►│ payload (b64)
                                                 ▼
                            Firestore entry { metadata…, payload }
recovery key ──HKDF──► recoveryKEK ──unwrap──► same DEK (account recovery)
```

* Changing the master password re-wraps the DEK; entries are never re-encrypted.
* `wrappedRecovery`, `salt` and `kdfParams` live in `users/{uid}/vault/meta`.
* `wrappedMaster` (the PIN wrap) stays on the device and is never uploaded. A 4-digit PIN has
  10,000 options, so a cloud or backup copy of its wrap could be brute-forced offline. The
  24-word recovery key is 256 bits and cannot be guessed.
* New device: sign in, type the 24 words, pick a new local PIN. The DEK is unwrapped with the
  recovery key and wrapped again under the new PIN, with the same salt and KDF params.

## 4 · Auth flow

States: `signedOut → authenticating → signedIn(noLocalVault? onboarding : vault)`
→ `unlocked ⇄ locked`.

* **Google, web app:** `signInWithPopup(GoogleAuthProvider)`.
* **Google, extension:** `chrome.identity.launchWebAuthFlow` in the service worker, then `signInWithCredential` (needs `GOOGLE_EXTENSION_CLIENT_ID`).
* **Email/password:** `createUserWithEmailAndPassword` /
  `signInWithEmailAndPassword`.
* Auth persists via Firebase's indexedDB persistence; extension popup rehydrates
  on open.
* Sign-out stops the sync. The local vault stays on the device and stays open until it is locked.

## 5 · Sync protocol (`core/cloud-sync.js`, `core/cloud.js`)

```
order:   meta check → pull → merge → push → save ledger → move cursor
meta:    CloudSync._syncMeta(uid) runs first on every sync, so an app that is open while another device
           rekeys stops before it uploads anything under the old key
           - other salt in the cloud            → VAULT_EXISTS, nothing is written
           - cloud recoveryVersion is higher    → copy its wrappedRecovery here, never push over it
           - no meta                            → create-only write (currentDocument.exists=false)
           - legacy wrappedMaster or higher local recoveryVersion → compare-and-set update (currentDocument.updateTime)
           - on CONFLICT, re-read meta once and decide again
pull:    runQuery entries where syncedAt >= cursor, ordered by syncedAt, 500 per page → mergeRemoteRecords()
           syncedAt is set by Firestore (updateTransforms REQUEST_TIME), so no device clock is involved.
           Entries from one commit share a syncedAt: a page must stay bigger than one commit (50 writes).
           The cursor is the last syncedAt seen (okey_sync_cursor_<uid>).
push:    ledger okey_pushed_<uid> (id → "version:updatedAt") says what the cloud holds.
           Only entries that differ from it are sent, in :commit batches of 50 (full-document writes).
prune:   after saving the ledger and moving the cursor, tombstones older than 30 days
           (SYNC.TOMBSTONE_RETENTION_DAYS) are dropped locally and best-effort deleted from Firestore.
failure: any failed step throws before the cursor moves. The next sync repeats the same work.
           There is no offline queue and no realtime listener.
merge:   last-writer-wins by (version, updatedAt, updatedBy device id)
rekey:   Vault.prepareRekey().commit() makes a new DEK and salt and writes the keys, every re-encrypted entry
           and the old key (sealed under the new one) in one storage write.
           CloudSync.rekeyCloud() then checks that the cloud salt is an old salt of this vault, pulls,
           takes in entries other devices saved under the old key, deletes and recreates vault/meta
           (mustNotExist), pushes all entries, resets the cursor to SYNC_EPOCH and removes the old key.
           If it fails, the next sync runs it again.
```

New device: sign in → type the 24 words → choose a local PIN (`restoreFromCloud` →
`Vault.restoreWithRecovery`). A backup file restores the same way (`restoreFromBackup`).

## 6 · Firestore schema

```
users/{uid}                     map
  email: string · createdAt: ts · displayName: string

users/{uid}/vault/meta          doc "meta"
  salt: string(b64) · kdfParamsRaw: string · wrappedRecovery: string(b64)
  recoveryVersion: number · formatVersion: number · updatedAt: ts   // no wrappedMaster, see §3

users/{uid}/vault/settings      doc "settings"
  <allowlisted settings keys> · updatedAt: ts

users/{uid}/entries/{id}
  // Own collection, not under vault/. Firestore doc paths need an even
  // segment count, so users/{uid}/vault/entries/{id} is not a valid doc path.
  id: string · entryType: "password"|"totp"|"note"|"card"|"identity"
  // domain and folder are inside payload. Documents of versions before 2026-12-31 have them in the open
  // too. The first device with the new version that reads such a document replaces it.
  version: number · isDeleted: bool · updatedAt: ts · updatedBy: string
  displayOrder: number · isPinned: bool · payload: string  // GCM b64, ≤100KB

users/{uid}/devices/{deviceId}
  id: string · name: string · platform: string · lastSeenAt: string
```

## 7 · Security rules (shipped as `firestore.rules`)

See [firestore.rules](../firestore.rules) for the live ruleset tested by
`npm run test:rules` (`tests/rules/firestore-rules.test.mjs`). Summary:

- Every path under `users/{uid}` requires `request.auth.uid == uid`.
- `users/{uid}` allows `get`, constrained `create`, `update`, and owner `delete` (for in-app account deletion after re-authentication).
- `users/{uid}/vault/{docId}` allows only `meta` and `settings`, rejects `wrappedMaster`, caps keys and field sizes, blocks lower `recoveryVersion`, and blocks changing `salt` in place.
- `users/{uid}/entries/{entryId}` requires `d.id == entryId`, string `payload` up to 102,400 chars, integer `version`, and blocks lower `version` updates.

## 8 · Module boundaries

| Module | Owns | Must not touch |
|---|---|---|
| `core/vault.js` | encrypted state machine | DOM, firebase, chrome.* |
| `core/cloud.js` | Firestore transport (REST, batched commits, paged pulls) | crypto primitives |
| `lib/firebase.js` | SDK init + auth state observable | vault internals |
| `src/extension/ui/`, `src/ui/` | views, motion, user intent | raw storage keys |
| content script | badge targeting + fill | network, storage.local |

## 9 · Failure modes

| Case | Behavior |
|---|---|
| Firebase unreachable | full offline mode; sync throws and the footer shows "Offline, will retry"; the next sync repeats from the same cursor |
| Not configured (no keys) | app runs local-only; cloud UI hidden |
| Wrong PIN | persisted backoff counters; vault wipe guard at 30 attempts (unchanged) |

## 10 · Bundle budget

popup JS ≤ 900 KB including modular Firebase SDK (auth + firestore).
CI fails above 900 KB. It was about 897,000 bytes on 2026-12-25.


## 11 · PWA session key

To stay unlocked across a quick page reload, the PWA keeps the unlock key as base64 in `sessionStorage`
(`src/pwa/lib/session.js`). Any script that runs in the page can read it, so it lives at most 2 minutes
after the last activity (`SECURITY.PWA_RELOAD_KEY_SECONDS`), even if the auto-lock time is longer. After
that a reload asks for the PIN. The in-page idle timer still locks at the user's auto-lock time, using the
key held in memory. The extension keeps its key in `chrome.storage.session`, which pages cannot read.

The Android app does not store this key at all. It has no reload button, and Android may write
`sessionStorage` to the disk. After Android closes the app, the user unlocks again.

## 12 · Clipboard clearing

A copied password is cleared after the time the user chose. In the extension an alarm in the service
worker does this, because the popup may be closed by then. The alarm does not read the clipboard first
(that would need the `clipboardRead` permission, which was declined). So a copy made outside OKey within
that time can still be wiped. A copy made inside OKey that must stay, such as the recovery words, cancels
the alarm. For a time under 30 seconds the worker also runs a plain timer, because Chrome rounds alarms up.
The timer and the alarm can fire together, so `clipboard-clear.js` runs one clear at a time. Otherwise
the first one to finish closes the helper page while the second still needs it, and the password stays.

## 13 · Auto-lock and the clock

`src/ui/idle.js` saves the time at which the vault must lock and compares it with the clock every 10
seconds, and at once when the app is shown again. One long timer is not enough, because timers stand
still while a phone or laptop sleeps: a vault with a 5 minute lock would still be open the next morning.

## 14 · Android app

The app runs the same page as the PWA. `src/core/native.js` tells the code whether it is inside the
app, and `OKeyNativePlugin.java` does what a web view cannot: fingerprint unlock, "Save as", the
clipboard, the 2FA camera scanner and Google sign-in. `docs/android-setup.md` explains each one.

For fingerprint unlock, the Android Keystore makes an AES-256-GCM key that never leaves the phone's
secure hardware and works only right after a strong fingerprint or face check. It seals the DEK, and
OKey stores the sealed copy where the WebAuthn copy of the PWA is stored. A rekey deletes it.

Filling in other apps uses the same page. `app.js` asks the Java code whether another app is waiting, and
if so shows only the picker of `src/pwa/views-autofill.js`. That window never syncs and shows no settings.
