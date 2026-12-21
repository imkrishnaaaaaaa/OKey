# OKey Secure Sharing and Emergency Access Design

Status: Design only (not implemented yet).
Version context: OKey `2.3.0`.

## Goal

Let an OKey user share selected vault items with another OKey user, or grant
delayed emergency access to a trusted contact, without Firestore or any server
ever reading plaintext secrets.

## Threat model

Assumed hostile or compromised:
- Firestore database contents (full read/dump by an attacker).
- Network traffic and browser logs.
- A revoked recipient trying to read future edits.

Out of scope for v1:
- A compromised unlocked device reading keys from memory.
- Preventing a recipient from screenshotting or copying a secret they already opened.

## Cryptographic key exchange

Each user who opts into sharing generates an asymmetric key pair on device:
- Algorithm: **X25519** (Web Crypto where supported, or audited pure-JS fallback) for key agreement, plus **Ed25519** for signing public keys.
- Public key: stored at `users/{uid}/sharing/publicKey` with a fingerprint shown in the UI.
- Private key: encrypted with the user's vault DEK (same AES-256-GCM envelope as entries) and synced in `users/{uid}/vault/sharingKey`.

### Fingerprint verification (anti-MITM)
- Because Firestore stores the public key, a compromised server could swap Alice's key with Eve's.
- Before the first share completes, Alice and Bob must compare a short 12-word or 6-group hex fingerprint out of band (in person, phone call, or trusted chat).
- Once verified, the peer fingerprint is pinned inside Alice's encrypted vault. Key changes trigger a hard warning.

## Shared item envelope

1. Alice creates a random 256-bit **Item Key** (`IK`) per shared item (not her vault DEK).
2. The shared item payload is encrypted with `IK` using AES-256-GCM.
3. For each recipient `R`, Alice computes a shared secret `DH(Alice_priv, R_pub)`, derives a wrap key via HKDF-SHA256, and wraps `IK`.
4. Firestore stores one document at `shares/{shareId}` containing:
   - `ownerUid`, `recipientUids[]` (access control only)
   - `ciphertext` (AES-256-GCM under `IK`, max 100 KB)
   - `wrappedKeys`: map of `uid -> { ephemeralPub, iv, ct }`
   - `version`, `updatedAt`, `expiresAt` (optional)

### Revocation
- Removing Bob from a share rotates `IK` and re-encrypts the item for remaining recipients only.
- Bob keeps anything he already decrypted before revocation (inherent limit of client-side sharing). OKey shows a clear reminder to rotate the shared site's password after revoking access.

## Emergency access flow

1. Alice designates Bob as a trusted contact with a waiting period (for example 7, 14, or 30 days).
2. Alice seals a separate **Emergency Grant** envelope containing a copy of her vault DEK wrapped to Bob's verified public key.
3. Bob can click **Request emergency access**, writing `status: 'pending'` and `requestedAt` (server timestamp).
4. Alice receives a prominent banner on every unlock during the waiting period and can click **Deny** at any time (cancels request, resets status).
5. Only when `request.time >= requestedAt + waitPeriod` do Firestore rules allow Bob to read the sealed Emergency Grant document.
6. Alice's vault recovery words are never shared. Rotating her encryption key (rekey) invalidates old emergency grants and prompts re-granting.

## Firestore rules sketch

- `users/{uid}/sharing/publicKey`: owner write, signed-in read (public key only, no secrets).
- `shares/{shareId}`: read only when `request.auth.uid in resource.data.recipientUids || request.auth.uid == resource.data.ownerUid`; update/delete only by `ownerUid`.
- `emergencyGrants/{grantId}`: grantee can create a request timestamp only once; grantee can read `wrappedDek` only after `waitPeriod` has elapsed and `status == 'approved'` or `status == 'pending'`.

## Implementation milestones (future)

1. Generate and pin X25519 + Ed25519 identity keys with fingerprint UI.
2. One-to-one read-only item share + Firestore rules emulator tests.
3. Revocation with automatic key rotation and password-change prompt.
4. Delayed emergency access with server-timestamp waiting period.
