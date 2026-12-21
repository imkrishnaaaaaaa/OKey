import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  enableBiometricUnlock,
  unlockWithBiometric,
  hasBiometricUnlock,
  disableBiometricUnlock,
} from '../src/core/biometric.js';
import { MemoryStorage } from './helpers.js';

function fakeCredentials(prfSeed) {
  const rawId = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
  const result = prfSeed ? { prf: { results: { first: prfSeed.buffer } } } : {};
  return {
    create: async () => ({ rawId, getClientExtensionResults: () => result }),
    get: async () => ({ rawId, getClientExtensionResults: () => result }),
  };
}

test('biometric enrollment wraps DEK with PRF output and unlocks back to exact bytes', async () => {
  const store = new MemoryStorage();
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const prf = crypto.getRandomValues(new Uint8Array(32));
  const creds = fakeCredentials(prf);

  assert.equal(await hasBiometricUnlock(store), false);
  await enableBiometricUnlock({ store, dekBytes: dek, credentials: creds, isSupported: true });
  assert.equal(await hasBiometricUnlock(store), true);

  const recovered = await unlockWithBiometric({ store, credentials: creds, isSupported: true });
  assert.deepEqual(recovered, dek);

  await disableBiometricUnlock(store);
  assert.equal(await hasBiometricUnlock(store), false);
});

test('biometric enrollment refuses when authenticator returns no PRF key material', async () => {
  const store = new MemoryStorage();
  const dek = crypto.getRandomValues(new Uint8Array(32));
  await assert.rejects(
    () => enableBiometricUnlock({ store, dekBytes: dek, credentials: fakeCredentials(null), isSupported: true }),
    /PRF/,
  );
  assert.equal(await hasBiometricUnlock(store), false);
});

test('biometric unlock fails cleanly when wrong PRF material is returned', async () => {
  const store = new MemoryStorage();
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const prf1 = crypto.getRandomValues(new Uint8Array(32));
  const prf2 = crypto.getRandomValues(new Uint8Array(32));
  await enableBiometricUnlock({ store, dekBytes: dek, credentials: fakeCredentials(prf1), isSupported: true });
  await assert.rejects(
    () => unlockWithBiometric({ store, credentials: fakeCredentials(prf2), isSupported: true }),
  );
});

test('biometric helpers reject when unsupported', async () => {
  const store = new MemoryStorage();
  const dek = crypto.getRandomValues(new Uint8Array(32));
  await assert.rejects(
    () => enableBiometricUnlock({ store, dekBytes: dek, credentials: null, isSupported: false }),
    /does not support/,
  );
  await assert.rejects(
    () => unlockWithBiometric({ store, credentials: null, isSupported: false }),
    /not available/,
  );
});
