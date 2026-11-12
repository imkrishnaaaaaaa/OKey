import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSettings } from '../src/core/settings.js';
import { SECURITY } from '../src/core/constants.js';

test('auto-lock never goes above the max', () => {
  assert.equal(sanitizeSettings({ autoLockTimeout: 3600 }).autoLockTimeout, SECURITY.MAX_AUTO_LOCK_SECONDS);
});

test('auto-lock not below the minimum', () => {
  assert.equal(sanitizeSettings({ autoLockTimeout: 1 }).autoLockTimeout, SECURITY.MIN_AUTO_LOCK_SECONDS);
});