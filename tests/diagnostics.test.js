import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  recordSyncError,
  readDiagnosticsLog,
  clearDiagnosticsLog,
  buildDiagnosticsSnapshot,
} from '../src/core/diagnostics.js';
import { STORAGE_KEYS } from '../src/core/constants.js';
import { MemoryStorage } from './helpers.js';

test('diagnostics records nothing while disabled', async () => {
  const store = new MemoryStorage();
  await recordSyncError(store, false, 'NETWORK');
  const log = await readDiagnosticsLog(store);
  assert.equal(log.lastSyncErrorCode, '');
  assert.equal(log.events.length, 0);
});

test('diagnostics sanitizes codes, tracks sizes, and clears cleanly', async () => {
  const store = new MemoryStorage();
  await store.set({
    [STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]: 2,
    [STORAGE_KEYS.VAULT_DATA]: 'encrypted-blob',
  });
  await recordSyncError(store, true, 'CONFLICT secret password!@#', () => '2026-12-21T00:00:00.000Z');
  const snap = await buildDiagnosticsSnapshot({
    store,
    entryCount: 12,
    settings: { diagnosticsEnabled: true, breachCheckEnabled: false },
  });
  assert.equal(snap.failedUnlocks, 2);
  assert.equal(snap.entryCount, 12);
  assert.equal(snap.lastSyncErrorCode, 'CONFLICTsecretpassword');
  assert.ok(snap.vaultBytes > 0);
  await clearDiagnosticsLog(store);
  const after = await readDiagnosticsLog(store);
  assert.equal(after.events.length, 0);
});
