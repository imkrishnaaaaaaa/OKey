/**
 * OKey Core: Biometric / WebAuthn quick unlock (PRF extension key wrapping).
 *
 * Wraps the vault DEK under a symmetric key derived from the device's WebAuthn
 * PRF extension. Never stores the PIN or raw DEK, and refuses to enable when
 * the platform authenticator does not return real PRF key material (no fake
 * unlock gates). PIN always remains the fallback.
 *
 * In the Android app a WebView has no WebAuthn. There the phone's key store seals
 * the DEK with a key that only a fingerprint or face check can use.
 */

import { CRYPTO, STORAGE_KEYS } from './constants.js';
import { bytesToBase64, base64ToBytes } from './encoding.js';
import { nativePlugin } from './native.js';

const RP_NAME = 'OKey';
const HKDF_INFO = new TextEncoder().encode('okey-biometric-dek-wrap-v1');

export function isWebAuthnSupported(nav = globalThis.navigator, win = globalThis) {
  return !!(
    win?.PublicKeyCredential &&
    nav?.credentials &&
    typeof nav.credentials.create === 'function' &&
    typeof nav.credentials.get === 'function'
  );
}

/** Can this device offer the switch at all? Turning it on can still fail, with a message. */
export const isBiometricSupported = () => !!nativePlugin() || isWebAuthnSupported();

const NATIVE_CRED = 'android-keystore';
const nativeMessage = (e) => ({
  CANCELLED: 'Fingerprint check cancelled. Use your PIN instead.',
  UNAVAILABLE: 'Set up a fingerprint or face in your phone settings first (Android 11 or newer).',
}[e?.code] || 'The fingerprint check failed. Use your PIN instead.');

async function enableNative(app, store, dekBytes) {
  let sealed;
  try {
    sealed = await app.biometricSeal({ dataBase64: bytesToBase64(dekBytes) });
  } catch (e) { throw new Error(nativeMessage(e)); }
  await store.set({
    [STORAGE_KEYS.BIOMETRIC_CRED_ID]: NATIVE_CRED,
    [STORAGE_KEYS.BIOMETRIC_WRAPPED]: JSON.stringify({ iv: sealed.iv, sealed: sealed.sealed }),
  });
  return { enabled: true };
}

async function unlockNative(app, store, packed) {
  try {
    const { dataBase64 } = await app.biometricOpen(JSON.parse(packed));
    return base64ToBytes(dataBase64);
  } catch (e) {
    if (e?.code !== 'KEY_GONE') throw new Error(nativeMessage(e));
    await disableBiometricUnlock(store);
    throw new Error('The fingerprints on this phone changed. Use your PIN, then turn fingerprint unlock on again in Settings.');
  }
}

async function deriveWrapKeyFromPrf(prfOutput, saltBytes) {
  const baseKey = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: HKDF_INFO },
    baseKey,
    { name: CRYPTO.ALGORITHM, length: CRYPTO.KEY_LENGTH },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function sealDek(dekBytes, wrapKey) {
  const iv = crypto.getRandomValues(new Uint8Array(CRYPTO.IV_LENGTH));
  const ct = await crypto.subtle.encrypt({ name: CRYPTO.ALGORITHM, iv, tagLength: CRYPTO.TAG_LENGTH }, wrapKey, dekBytes);
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ct))}`;
}

async function openDek(sealed, wrapKey) {
  const [ivB64, ctB64] = String(sealed || '').split('.');
  if (!ivB64 || !ctB64) throw new Error('Stored biometric key is damaged.');
  const iv = /** @type {Uint8Array<ArrayBuffer>} */ (base64ToBytes(ivB64));
  const ct = /** @type {Uint8Array<ArrayBuffer>} */ (base64ToBytes(ctB64));
  const pt = await crypto.subtle.decrypt({ name: CRYPTO.ALGORITHM, iv, tagLength: CRYPTO.TAG_LENGTH }, wrapKey, ct);
  return new Uint8Array(pt);
}

/** True when this device has a saved biometric wrap ready for quick unlock. */
export async function hasBiometricUnlock(store) {
  const raw = await store.get([STORAGE_KEYS.BIOMETRIC_CRED_ID, STORAGE_KEYS.BIOMETRIC_WRAPPED]);
  return !!(raw[STORAGE_KEYS.BIOMETRIC_CRED_ID] && raw[STORAGE_KEYS.BIOMETRIC_WRAPPED]);
}

/** Remove saved biometric credential metadata and wrapped DEK from this device. */
export async function disableBiometricUnlock(store) {
  await nativePlugin()?.biometricForget().catch(() => {}); // without the sealed copy that key opens nothing
  await store.remove([STORAGE_KEYS.BIOMETRIC_CRED_ID, STORAGE_KEYS.BIOMETRIC_WRAPPED]);
}

/** One fingerprint or face check. @returns {Promise<ArrayBuffer|undefined>} the key that only this credential can make */
async function askForKey({ credentials, rpId, credId, prfSalt }) {
  const assertion = /** @type {any} */ (await credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId,
      allowCredentials: [{ type: 'public-key', id: credId }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  }));
  return assertion?.getClientExtensionResults?.()?.prf?.results?.first;
}

/**
 * Enroll a platform WebAuthn credential with PRF and wrap the current DEK.
 * Throws a plain Error when the device lacks WebAuthn or PRF support.
 */
export async function enableBiometricUnlock({
  store,
  dekBytes,
  userLabel = 'OKey vault',
  rpId = globalThis.location?.hostname || 'localhost',
  credentials = globalThis.navigator?.credentials,
  isSupported = isWebAuthnSupported(),
}) {
  const app = nativePlugin();
  if (!app && (!isSupported || !credentials?.create)) {
    throw new Error('This device does not support biometric quick unlock. Use your PIN instead.');
  }
  if (!(dekBytes instanceof Uint8Array) || dekBytes.length !== 32) {
    throw new Error('Unlock the vault with your PIN before enabling biometric unlock.');
  }
  if (app) return enableNative(app, store, dekBytes);
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const prfSalt = crypto.getRandomValues(new Uint8Array(32));

  const cred = /** @type {any} */ (await credentials.create({
    publicKey: {
      challenge,
      rp: { name: RP_NAME, id: rpId },
      user: { id: userId, name: userLabel, displayName: userLabel },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },   // ES256
        { type: 'public-key', alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  }));

  if (!cred?.rawId) throw new Error('Biometric setup was cancelled.');
  const ext = typeof cred.getClientExtensionResults === 'function' ? cred.getClientExtensionResults() : {};
  // Some devices only promise the key here and hand it out at the first sign-in.
  const first = ext?.prf?.results?.first
    || (ext?.prf?.enabled ? await askForKey({ credentials, rpId, credId: new Uint8Array(cred.rawId), prfSalt }) : null);
  if (!first || new Uint8Array(first).byteLength < 16) {
    throw new Error('This device does not support WebAuthn key wrapping (PRF). Use your PIN instead.');
  }

  const prfBytes = new Uint8Array(first).slice();
  let wrappedDek;
  try {
    const wrapKey = await deriveWrapKeyFromPrf(prfBytes, prfSalt);
    wrappedDek = await sealDek(dekBytes, wrapKey);
  } finally {
    prfBytes.fill(0);
  }

  await store.set({
    [STORAGE_KEYS.BIOMETRIC_CRED_ID]: bytesToBase64(new Uint8Array(cred.rawId)),
    [STORAGE_KEYS.BIOMETRIC_WRAPPED]: JSON.stringify({ salt: bytesToBase64(prfSalt), wrapped: wrappedDek }),
  });
  return { enabled: true };
}

/**
 * Unlock the vault DEK using the saved WebAuthn PRF credential.
 * Returns a fresh Uint8Array(32) DEK that the caller must wipe after use.
 */
export async function unlockWithBiometric({
  store,
  rpId = globalThis.location?.hostname || 'localhost',
  credentials = globalThis.navigator?.credentials,
  isSupported = isWebAuthnSupported(),
}) {
  const app = nativePlugin();
  if (!app && (!isSupported || !credentials?.get)) {
    throw new Error('Biometric unlock is not available on this device. Use your PIN instead.');
  }
  const raw = await store.get([STORAGE_KEYS.BIOMETRIC_CRED_ID, STORAGE_KEYS.BIOMETRIC_WRAPPED]);
  const credIdB64 = raw[STORAGE_KEYS.BIOMETRIC_CRED_ID];
  const packed = raw[STORAGE_KEYS.BIOMETRIC_WRAPPED];
  if (!credIdB64 || !packed) throw new Error('Biometric unlock is not set up on this device.');
  if (app) return unlockNative(app, store, packed);

  let parsed;
  try { parsed = JSON.parse(packed); } catch { throw new Error('Stored biometric key is damaged.'); }
  const prfSalt = base64ToBytes(parsed.salt);
  const first = await askForKey({ credentials, rpId, credId: base64ToBytes(credIdB64), prfSalt });
  if (!first || new Uint8Array(first).byteLength < 16) {
    throw new Error('Biometric check did not return a decryption key. Use your PIN instead.');
  }

  const prfBytes = new Uint8Array(first).slice();
  try {
    const wrapKey = await deriveWrapKeyFromPrf(prfBytes, prfSalt);
    return await openDek(parsed.wrapped, wrapKey);
  } finally {
    prfBytes.fill(0);
  }
}
