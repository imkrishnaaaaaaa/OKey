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
// ---- device-only settings (F98) ----
import { mergeRemoteSettings as mergeRemote, stripDeviceOnly } from '../src/core/settings.js';
import { DEFAULT_SETTINGS as DEFAULTS } from '../src/core/constants.js';

test('settings from the cloud cannot turn on auto-submit or fill-on-load', () => {
  const local = { ...DEFAULTS, autoSubmitEnabled: false, autoFillSingleMatch: false };
  const merged = mergeRemote(local, { autoSubmitEnabled: true, autoFillSingleMatch: true, theme: 'light' });
  assert.equal(merged.autoSubmitEnabled, false);
  assert.equal(merged.autoFillSingleMatch, false);
  assert.equal(merged.theme, 'light', 'other settings still sync');
});

test('device-only settings are not sent to the cloud', () => {
  const sent = stripDeviceOnly({ ...DEFAULTS, autoSubmitEnabled: true, autoFillSingleMatch: true });
  assert.equal('autoSubmitEnabled' in sent, false);
  assert.equal('autoFillSingleMatch' in sent, false);
  assert.equal(sent.theme, DEFAULTS.theme);
});

test('a new install locks after 5 minutes, and a time the user picked is kept (F116)', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
  assert.equal(SECURITY.DEFAULT_AUTO_LOCK_SECONDS, 300);
  assert.equal(DEFAULT_SETTINGS.autoLockTimeout, 300);
  assert.equal(sanitizeSettings({ autoLockTimeout: 60 }).autoLockTimeout, 60);
  assert.equal(sanitizeSettings({ ...DEFAULT_SETTINGS, autoLockTimeout: 900 }).autoLockTimeout, 900);
});
