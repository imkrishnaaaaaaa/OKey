/** Settings, sync status and the network, through the real app core. Findings M1, M4, M9, N1, N18, N22 of review.md. */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
dom.documentElement = dom.createElement('html');
const heard = {};
globalThis.addEventListener = /** @type {any} */ ((type, f) => { (heard[type] ||= []).push(f); });
const emit = (type) => { for (const f of heard[type] || []) f({}); };
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { mergeRemoteSettings, stripDeviceOnly } = await import('../src/core/settings.js');
const { ctx, attachCore, saveSettings, trySync, scheduleSync, configureShell, onUserChanged, syncLabel, readLastSync } = await import('../src/ui/app-core.js');

const flush = () => new Promise((r) => setTimeout(r, 15));
let cloud;
let storage;
beforeEach(() => {
  storage = new MemoryStorage();
  let unlocked = true;
  cloud = {
    settings: { ...stripDeviceOnly(DEFAULT_SETTINGS), autoLockTimeout: 900 }, online: true, syncs: 0, error: null, duringPull: null,
    lock() { unlocked = false; },
    async sync() { this.syncs++; if (this.error) throw this.error; if (!this.online) throw Object.assign(new Error('x'), { code: 'NETWORK' }); return { pushed: 0, pulled: 0, skipped: this.skipped }; },
    async pushSettings(s) { if (!this.online) throw Object.assign(new Error('x'), { code: 'NETWORK' }); this.settings = structuredClone(stripDeviceOnly(s)); },
    async pullSettings(local, { apply }) { const remote = structuredClone(this.settings); await this.duringPull?.(); apply(mergeRemoteSettings(local, remote)); },
  };
  attachCore({ storage, vault: /** @type {any} */ ({ isUnlocked: () => unlocked }) });
  Object.assign(ctx, { settings: { ...DEFAULT_SETTINGS, autoLockTimeout: 900 }, user: { uid: 'u1' }, cloudSync: cloud, syncStatus: 'idle', syncError: null, syncNote: '', lastSyncAt: 0 });
});

test('M1: a setting changed offline wins over the old copy in the cloud', async () => {
  cloud.online = false;
  await saveSettings({ autoLockTimeout: 30 });
  await trySync();
  cloud.online = true;
  await trySync();
  assert.equal(ctx.settings.autoLockTimeout, 30);
  assert.equal(cloud.settings.autoLockTimeout, 30);
  cloud.settings.autoLockTimeout = 60; // now another device changes it
  await trySync();
  assert.equal(ctx.settings.autoLockTimeout, 60, 'later changes from the cloud still arrive');
});

test('M1: a pull that was already running does not overwrite a change made meanwhile', async () => {
  cloud.duringPull = async () => { cloud.duringPull = null; await saveSettings({ autoLockTimeout: 30 }); };
  await trySync();
  assert.equal(ctx.settings.autoLockTimeout, 30);
});

test('M4: a change in the popup is told to the worker at once', () => {
  let told = 0;
  configureShell({ onChange: () => { told++; } });
  scheduleSync();
  assert.equal(told, 1);
  configureShell({});
});

test('M9: the network coming back starts one sync, but not when locked or signed out', async () => {
  cloud.online = false;
  await trySync();
  cloud.online = true;
  cloud.syncs = 0;
  emit('online');
  await flush();
  assert.equal(cloud.syncs, 1);
  assert.equal(ctx.syncStatus, 'ok');
  ctx.user = null; emit('online'); await flush();
  assert.equal(cloud.syncs, 1);
  ctx.user = { uid: 'u1' }; cloud.lock(); emit('online'); await flush();
  assert.equal(cloud.syncs, 1);
});

test('M9: an app that is shown again after some minutes syncs, a quick look away does not', async () => {
  await trySync();
  cloud.syncs = 0;
  dom.dispatch('visibilitychange'); await flush();
  assert.equal(cloud.syncs, 0);
  ctx.lastSyncAt = Date.now() - 6 * 60_000;
  dom.dispatch('visibilitychange'); await flush();
  assert.equal(cloud.syncs, 1);
});

test('N1: after signing out, or with another account, the old "Synced" is gone', async () => {
  await trySync();
  assert.match(syncLabel(), /^Synced/);
  await onUserChanged(null);
  assert.equal(syncLabel(), 'Local only');
  assert.equal(ctx.lastSyncAt, 0);
});

test('N22: the time of the last sync is there after a new start, for the same account only', async () => {
  await trySync();
  const at = ctx.lastSyncAt;
  ctx.lastSyncAt = 0;
  assert.equal(await readLastSync('u1'), at);
  assert.equal(await readLastSync('u2'), 0);
  assert.ok((await storage.get(STORAGE_KEYS.LAST_SYNC_AT))[STORAGE_KEYS.LAST_SYNC_AT]);
});

test('N22: a different vault is not called offline', async () => {
  cloud.error = Object.assign(new Error('x'), { code: 'VAULT_EXISTS' });
  await trySync();
  assert.equal(syncLabel(), 'This account has a different vault');
});

test('N18: a login the server refused is not called too big', async () => {
  cloud.skipped = ['a', 'b'];
  await trySync();
  assert.equal(syncLabel(), 'Synced. 2 logins could not be synced');
});
